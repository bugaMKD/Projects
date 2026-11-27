-- PSP Step 5A: delivery impacts and append-only audited changes.
-- Run AFTER 20261119130000_create_psp_releases.sql.
-- This migration contains no data backfill; releases remain unchanged.

create table public.psp_delivery_impacts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  release_id text not null,
  impact_id text not null,
  payload jsonb not null,
  revision bigint not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, release_id, impact_id),
  foreign key (owner_id, release_id) references public.psp_releases(owner_id, id) on delete cascade,
  constraint psp_impact_id_valid check (length(btrim(impact_id)) > 0),
  constraint psp_impact_payload_id check (jsonb_typeof(payload) = 'object' and payload ->> 'id' = impact_id),
  constraint psp_impact_payload_flags check (
    jsonb_typeof(payload -> 'isActive') = 'boolean'
    and jsonb_typeof(payload -> 'isDeleted') = 'boolean'
    and jsonb_typeof(payload -> 'isAffectingDelivery') = 'boolean'
  )
);

create table public.psp_delivery_impact_audit (
  owner_id uuid not null,
  release_id text not null,
  impact_id text not null,
  version bigint not null check (version >= 1),
  audit_id text not null check (length(btrim(audit_id)) > 0),
  action text not null check (action in ('created','updated','deleted','restored')),
  changed_at timestamptz not null default now(),
  changed_by uuid not null references auth.users(id),
  snapshot jsonb not null,
  primary key (owner_id, release_id, impact_id, version),
  unique (owner_id, audit_id),
  foreign key (owner_id, release_id, impact_id)
    references public.psp_delivery_impacts(owner_id, release_id, impact_id) on delete cascade,
  constraint psp_impact_audit_snapshot_id check (jsonb_typeof(snapshot) = 'object' and snapshot ->> 'id' = impact_id)
);

create index psp_impacts_by_release_idx on public.psp_delivery_impacts(owner_id, release_id);
create index psp_impact_audit_lookup_idx on public.psp_delivery_impact_audit(owner_id, release_id, impact_id, version desc);

alter table public.psp_delivery_impacts enable row level security;
alter table public.psp_delivery_impact_audit enable row level security;

create policy "Read own delivery impacts" on public.psp_delivery_impacts
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "Read own delivery impact audit" on public.psp_delivery_impact_audit
  for select to authenticated using ((select auth.uid()) = owner_id);

-- No client INSERT/UPDATE/DELETE permissions. This prevents editing history directly,
-- and makes every change flow through the atomic function below.
revoke all on public.psp_delivery_impacts from public, anon, authenticated;
revoke all on public.psp_delivery_impact_audit from public, anon, authenticated;
grant select on public.psp_delivery_impacts to authenticated;
grant select on public.psp_delivery_impact_audit to authenticated;

create function public.psp_apply_delivery_impact(
  p_release_id text,
  p_impact_id text,
  p_expected_revision bigint,
  p_action text,
  p_payload jsonb,
  p_audit_id text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_old public.psp_delivery_impacts%rowtype;
  v_version bigint;
  v_stamp timestamptz := now();
  v_event jsonb;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_release_id is null or btrim(p_release_id) = '' or p_impact_id is null or btrim(p_impact_id) = '' then
    raise exception 'Release and impact IDs are required';
  end if;
  if p_audit_id is null or btrim(p_audit_id) = '' then raise exception 'Audit ID is required'; end if;
  if p_action not in ('created','updated','deleted','restored') then raise exception 'Invalid audit action'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or p_payload ->> 'id' is distinct from p_impact_id then
    raise exception 'Invalid impact payload ID';
  end if;
  if jsonb_typeof(p_payload -> 'isActive') is distinct from 'boolean'
     or jsonb_typeof(p_payload -> 'isDeleted') is distinct from 'boolean'
     or jsonb_typeof(p_payload -> 'isAffectingDelivery') is distinct from 'boolean'
     or jsonb_typeof(p_payload -> 'title') is distinct from 'string'
     or length(btrim(p_payload ->> 'title')) not between 1 and 160
     or p_payload ->> 'category' not in ('risk','dependency','impediment')
     or p_payload ->> 'mechanism' not in ('throughput','blockedScope')
     or jsonb_typeof(p_payload -> 'start') is distinct from 'number'
     or jsonb_typeof(p_payload -> 'end') is distinct from 'number'
     or (p_payload ->> 'start')::numeric < 0
     or (p_payload ->> 'end')::numeric <= (p_payload ->> 'start')::numeric
     or jsonb_typeof(p_payload -> 'notes') is distinct from 'string'
     or length(p_payload ->> 'notes') > 2000
     or (p_payload -> 'externalUrl' <> 'null'::jsonb and jsonb_typeof(p_payload -> 'externalUrl') is distinct from 'string')
  then raise exception 'Invalid delivery impact content'; end if;
  if p_payload ->> 'mechanism' = 'throughput' then
    if jsonb_typeof(p_payload -> 'deliveryAffectedPercent') is distinct from 'number'
       or (p_payload ->> 'deliveryAffectedPercent')::numeric not between 0 and 100
       or p_payload -> 'blockedStoryPoints' is distinct from 'null'::jsonb
    then raise exception 'Invalid throughput impact'; end if;
  else
    if jsonb_typeof(p_payload -> 'blockedStoryPoints') is distinct from 'number'
       or (p_payload ->> 'blockedStoryPoints')::numeric < 0
       or p_payload -> 'deliveryAffectedPercent' is distinct from 'null'::jsonb
    then raise exception 'Invalid blocked scope impact'; end if;
  end if;

  -- Ownership checked against the canonical release, not caller-supplied owner data.
  perform 1 from public.psp_releases where owner_id = v_owner and id = p_release_id;
  if not found then raise exception 'Release not found or access denied' using errcode = '42501'; end if;

  select * into v_old from public.psp_delivery_impacts
    where owner_id = v_owner and release_id = p_release_id and impact_id = p_impact_id
    for update;

  if p_action = 'created' then
    if found or p_expected_revision is not null then raise exception 'Impact already exists or invalid create revision' using errcode = '40001'; end if;
    if p_payload -> 'isDeleted' <> 'false'::jsonb then raise exception 'Cannot create archived impact'; end if;
    insert into public.psp_delivery_impacts(owner_id, release_id, impact_id, payload)
      values (v_owner, p_release_id, p_impact_id, p_payload);
    v_version := 1;
  else
    if not found or p_expected_revision is distinct from v_old.revision then
      raise exception 'Impact changed remotely; reload before saving' using errcode = '40001';
    end if;
    if p_payload = v_old.payload then raise exception 'No changes to audit'; end if;
    if p_action = 'updated' then
      if v_old.payload -> 'isDeleted' = 'true'::jsonb or p_payload -> 'isDeleted' <> 'false'::jsonb then
        raise exception 'Cannot update archived impact';
      end if;
    elsif p_action = 'deleted' then
      if v_old.payload -> 'isDeleted' <> 'false'::jsonb or
         p_payload <> jsonb_set(v_old.payload, '{isDeleted}', 'true'::jsonb) then
        raise exception 'Archive can only change isDeleted';
      end if;
    elsif p_action = 'restored' then
      if v_old.payload -> 'isDeleted' <> 'true'::jsonb or
         p_payload <> jsonb_set(v_old.payload, '{isDeleted}', 'false'::jsonb) then
        raise exception 'Restore can only change isDeleted';
      end if;
    end if;
    v_version := v_old.revision + 1;
    update public.psp_delivery_impacts
      set payload = p_payload, revision = v_version, updated_at = v_stamp
      where owner_id = v_owner and release_id = p_release_id and impact_id = p_impact_id;
  end if;

  insert into public.psp_delivery_impact_audit(
    owner_id, release_id, impact_id, version, audit_id, action, changed_at, changed_by, snapshot
  ) values (v_owner, p_release_id, p_impact_id, v_version, p_audit_id, p_action, v_stamp, v_owner, p_payload);

  v_event := jsonb_build_object('id', p_audit_id, 'impactId', p_impact_id,
    'version', v_version, 'action', p_action, 'changedAt', v_stamp,
    'changedBy', v_owner, 'snapshot', p_payload);
  return jsonb_build_object('entry', p_payload, 'revision', v_version, 'audit', v_event);
end;
$$;

revoke all on function public.psp_apply_delivery_impact(text,text,bigint,text,jsonb,text) from public;
grant execute on function public.psp_apply_delivery_impact(text,text,bigint,text,jsonb,text) to authenticated;
