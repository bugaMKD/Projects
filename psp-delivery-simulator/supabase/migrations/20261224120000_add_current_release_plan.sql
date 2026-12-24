-- PSP Current Forecast / persistence foundation.
-- No backfill, data rewrite, or new tables. An absent currentPlan inherits the immutable BL.
-- The original draft and establishedBaseline JSON are still protected server-side.

begin;

create or replace function public.psp_releases_before_update()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.id is distinct from old.id
     or new.created_at is distinct from old.created_at then
    raise exception 'Release identity and ownership cannot be changed';
  end if;

  if old.payload ->> 'baselineStatus' = 'established' then
    if new.payload ->> 'baselineStatus' is distinct from 'established'
       or new.payload -> 'establishedBaseline' is distinct from old.payload -> 'establishedBaseline'
       or new.payload -> 'draft' is distinct from old.payload -> 'draft'
       or (new.payload - 'updatedAt' - 'completedSprintPoints' - 'sprintResults' - 'currentPlan')
          is distinct from
          (old.payload - 'updatedAt' - 'completedSprintPoints' - 'sprintResults' - 'currentPlan')
    then
      raise exception 'Established PSP baseline is immutable';
    end if;
    if old.payload ? 'currentPlan' and not (new.payload ? 'currentPlan') then
      raise exception 'Cannot silently remove a saved current plan';
    end if;
  end if;

  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- Revoke remains explicit even though CREATE OR REPLACE preserves privileges.
revoke all on function public.psp_releases_before_update() from public;

-- Validate currentPlan on both insert and update, independently of the caller.
-- Keep all other baseline, ownership, revision and RLS rules unchanged.
create function public.psp_validate_release_current_plan()
returns trigger language plpgsql set search_path = ''
as $$
declare
  plan jsonb;
  item jsonb;
  member_id text;
  seen_ids text[] := array[]::text[];
begin
  if not (new.payload ? 'currentPlan') then
    return new;
  end if;
  if new.payload ->> 'baselineStatus' is distinct from 'established' then
    raise exception 'Current plan requires an established baseline';
  end if;

  plan := new.payload -> 'currentPlan';
  if jsonb_typeof(plan) is distinct from 'object'
     or (plan - 'scopeStoryPoints' - 'variationPercent' - 'sprintMembers') <> '{}'::jsonb
     or jsonb_typeof(plan -> 'scopeStoryPoints') is distinct from 'number'
     or jsonb_typeof(plan -> 'variationPercent') is distinct from 'number'
     or jsonb_typeof(plan -> 'sprintMembers') is distinct from 'array' then
    raise exception 'Invalid current plan shape';
  end if;

  if (plan ->> 'scopeStoryPoints')::numeric <= 0
     or (plan ->> 'scopeStoryPoints')::numeric > 1.7976931348623157e308::numeric
     or (plan ->> 'variationPercent')::numeric < 0
     or (plan ->> 'variationPercent')::numeric > 30
     or jsonb_array_length(plan -> 'sprintMembers') = 0 then
    raise exception 'Invalid current plan scope, variation or capacity';
  end if;

  for item in select value from pg_catalog.jsonb_array_elements(plan -> 'sprintMembers')
  loop
    if jsonb_typeof(item) is distinct from 'object'
       or (item - 'id' - 'name' - 'role' - 'availableDays' - 'productivity') <> '{}'::jsonb
       or jsonb_typeof(item -> 'id') is distinct from 'string'
       or jsonb_typeof(item -> 'name') is distinct from 'string'
       or jsonb_typeof(item -> 'role') is distinct from 'string'
       or jsonb_typeof(item -> 'availableDays') is distinct from 'number'
       or jsonb_typeof(item -> 'productivity') is distinct from 'number' then
      raise exception 'Invalid current plan member shape';
    end if;

    member_id := btrim(item ->> 'id');
    if member_id = ''
       or btrim(item ->> 'name') = ''
       or member_id = any(seen_ids)
       or (item ->> 'role') not in ('SE', 'QA')
       or (item ->> 'availableDays')::numeric < 0
       or (item ->> 'availableDays')::numeric > 1.7976931348623157e308::numeric
       or (item ->> 'productivity')::numeric < 0
       or (item ->> 'productivity')::numeric > 1 then
      raise exception 'Invalid current plan team member';
    end if;

    seen_ids := array_append(seen_ids, member_id);
  end loop;
  return new;
end;
$$;

create trigger psp_releases_validate_current_plan_trg
  before insert or update on public.psp_releases
  for each row execute function public.psp_validate_release_current_plan();

revoke all on function public.psp_validate_release_current_plan() from public;

commit;
