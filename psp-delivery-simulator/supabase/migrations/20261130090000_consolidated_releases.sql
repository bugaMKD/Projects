-- PSP Consolidated Releases / Iteration 1
-- References only. Does NOT modify psp_releases, source forecasts, or baselines.
-- A source release cannot be deleted while selected by a consolidated release.

create table public.psp_consolidated_releases (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(btrim(id)) > 0),
  name text not null check (length(btrim(name)) between 1 and 160),
  revision bigint not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create table public.psp_consolidated_members (
  owner_id uuid not null,
  consolidated_id text not null,
  source_release_id text not null,
  position integer not null check (position >= 0 and position < 50),
  primary key (owner_id, consolidated_id, source_release_id),
  unique (owner_id, consolidated_id, position),
  foreign key (owner_id, consolidated_id)
    references public.psp_consolidated_releases(owner_id, id) on delete cascade,
  foreign key (owner_id, source_release_id)
    references public.psp_releases(owner_id, id) on delete restrict
);

create index psp_consolidated_members_source_idx
  on public.psp_consolidated_members (owner_id, source_release_id);

alter table public.psp_consolidated_releases enable row level security;
alter table public.psp_consolidated_members enable row level security;

create policy "Read own consolidated releases" on public.psp_consolidated_releases
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Read own consolidated memberships" on public.psp_consolidated_members
  for select to authenticated using (owner_id = (select auth.uid()));

-- Browser clients can read but cannot bypass referential integrity or revision checks.
revoke all on public.psp_consolidated_releases from public, anon, authenticated;
revoke all on public.psp_consolidated_members from public, anon, authenticated;
grant select on public.psp_consolidated_releases to authenticated;
grant select on public.psp_consolidated_members to authenticated;

create function public.psp_save_consolidated_release(
  p_id text,
  p_name text,
  p_source_release_ids text[],
  p_expected_revision bigint default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_previous public.psp_consolidated_releases%rowtype;
  v_revision bigint;
  v_created timestamptz;
  v_updated timestamptz;
  v_count integer;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_id is null or btrim(p_id) = '' then raise exception 'Consolidated release ID is required'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 160 then raise exception 'Invalid consolidated release name'; end if;
  if p_source_release_ids is null or cardinality(p_source_release_ids) not between 2 and 50 then
    raise exception 'Select between 2 and 50 individual releases';
  end if;
  if exists (select 1 from unnest(p_source_release_ids) as source(id) where source.id is null or btrim(source.id) = '') then
    raise exception 'Invalid source release ID';
  end if;
  if (select count(distinct source.id) from unnest(p_source_release_ids) as source(id)) <> cardinality(p_source_release_ids) then
    raise exception 'Duplicate source release ID';
  end if;

  -- A source must be an OWNED individual release, not another consolidated release.
  select count(*) into v_count from public.psp_releases
    where owner_id = v_owner and id = any(p_source_release_ids);
  if v_count <> cardinality(p_source_release_ids) then
    raise exception 'One or more source releases are missing or not owned by the user' using errcode = '42501';
  end if;

  select * into v_previous from public.psp_consolidated_releases
    where owner_id = v_owner and id = p_id for update;
  if found then
    if p_expected_revision is distinct from v_previous.revision then
      raise exception 'Consolidated release changed remotely; reload first' using errcode = '40001';
    end if;
    update public.psp_consolidated_releases
      set name = btrim(p_name), revision = revision + 1, updated_at = now()
      where owner_id = v_owner and id = p_id
      returning revision, created_at, updated_at into v_revision, v_created, v_updated;
    delete from public.psp_consolidated_members
      where owner_id = v_owner and consolidated_id = p_id;
  else
    if p_expected_revision is not null then
      raise exception 'Consolidated release does not exist; reload first' using errcode = '40001';
    end if;
    insert into public.psp_consolidated_releases(owner_id, id, name)
      values(v_owner, p_id, btrim(p_name))
      returning revision, created_at, updated_at into v_revision, v_created, v_updated;
  end if;

  insert into public.psp_consolidated_members(owner_id, consolidated_id, source_release_id, position)
    select v_owner, p_id, source.id, (source.ordinality - 1)::integer
      from unnest(p_source_release_ids) with ordinality as source(id, ordinality);

  return jsonb_build_object('id', p_id, 'name', btrim(p_name),
    'sourceReleaseIds', to_jsonb(p_source_release_ids),
    'revision', v_revision, 'createdAt', v_created, 'updatedAt', v_updated);
end;
$$;

create function public.psp_delete_consolidated_release(p_id text, p_expected_revision bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_count integer;
begin
  if v_owner is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  delete from public.psp_consolidated_releases
    where owner_id = v_owner and id = p_id and revision = p_expected_revision;
  get diagnostics v_count = row_count;
  if v_count <> 1 then raise exception 'Consolidated release changed or is missing; reload first' using errcode = '40001'; end if;
  return true;
end;
$$;

revoke all on function public.psp_save_consolidated_release(text,text,text[],bigint) from public;
revoke all on function public.psp_delete_consolidated_release(text,bigint) from public;
grant execute on function public.psp_save_consolidated_release(text,text,text[],bigint) to authenticated;
grant execute on function public.psp_delete_consolidated_release(text,bigint) to authenticated;
