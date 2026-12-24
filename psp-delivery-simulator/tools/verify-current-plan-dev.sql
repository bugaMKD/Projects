-- DEV ONLY: run after applying 20261224120000_add_current_release_plan.sql.
-- Inserts a uniquely identified temporary release, verifies the database
-- trigger/validator and rolls back everything. Requires an existing DEV auth user.
-- SQL Editor owner/admin execution checks the database trigger, not client RLS.

begin;

do $$
declare
  test_owner uuid;
  test_id text := 'cf-contract-' || gen_random_uuid()::text;
  original jsonb;
  plan jsonb;
  saved jsonb;
  saved_revision bigint;
begin
  select id into test_owner from auth.users limit 1;
  if test_owner is null then
    raise exception 'DEV verification requires an existing auth user';
  end if;

  original := jsonb_build_object(
    'id', test_id, 'schemaVersion', 1, 'baselineStatus', 'established',
    'createdAt', '2026-12-24T10:00:00Z', 'updatedAt', '2026-12-24T10:00:00Z',
    'draft', '{"release":{"releaseName":"CF contract only","scopeStoryPoints":200,"variationPercent":15},"historical":{"deliveredStoryPoints":100,"seEffectiveDays":100,"qaEffectiveDays":50},"sprintMembers":[{"id":"se","name":"SE","role":"SE","availableDays":10,"productivity":1},{"id":"qa","name":"QA","role":"QA","availableDays":5,"productivity":1}]}'::jsonb,
    'completedSprintPoints', jsonb_build_array(12),
    'sprintResults', '[{"completedStoryPoints":12,"seEffectiveDays":8,"qaEffectiveDays":4}]'::jsonb
  );
  original := original || jsonb_build_object(
    'establishedBaseline', (original -> 'draft') || '{"forecast":{"forecastStatus":"forecastable","forecastFinishes":{"optimistic":18,"realistic":20,"pessimistic":24},"scenarioThroughputs":{"optimistic":11.5,"realistic":10,"pessimistic":8.5},"points":[{"sprintNumber":0,"sprint":"Start","scope":200,"optimistic":0,"realistic":0,"pessimistic":0}]}}'::jsonb
  );
  plan := '{"scopeStoryPoints":240,"variationPercent":20,"sprintMembers":[{"id":"se","name":"SE","role":"SE","availableDays":8,"productivity":1},{"id":"qa","name":"QA","role":"QA","availableDays":5,"productivity":0.8}]}'::jsonb;

  insert into public.psp_releases(id, owner_id, payload) values(test_id, test_owner, original);
  update public.psp_releases set payload = payload || jsonb_build_object('currentPlan', plan)
    where id = test_id and owner_id = test_owner;
  select payload, revision into saved, saved_revision
    from public.psp_releases where id = test_id and owner_id = test_owner;
  if saved_revision <> 2
      or saved -> 'currentPlan' is distinct from plan
      or saved -> 'establishedBaseline' is distinct from original -> 'establishedBaseline'
      or saved -> 'draft' is distinct from original -> 'draft'
      or saved -> 'completedSprintPoints' is distinct from original -> 'completedSprintPoints' then
    raise exception 'CF save must preserve baseline, draft, actuals and increment revision';
  end if;

  -- A subsequent actual entry preserves the latest current plan.
  update public.psp_releases
    set payload = payload || '{"completedSprintPoints":[12,15],"sprintResults":[{"completedStoryPoints":12,"seEffectiveDays":8,"qaEffectiveDays":4},{"completedStoryPoints":15,"seEffectiveDays":9,"qaEffectiveDays":4}]}'::jsonb
    where id = test_id and owner_id = test_owner;
  select payload, revision into saved, saved_revision
    from public.psp_releases where id = test_id and owner_id = test_owner;
  if saved_revision <> 3 or saved -> 'currentPlan' is distinct from plan then
    raise exception 'Actual save must preserve current plan';
  end if;

  -- Invalid current plan updates fail before any revision is committed.
  begin
    update public.psp_releases set payload = jsonb_set(payload, '{currentPlan,scopeStoryPoints}', '-1'::jsonb)
      where id = test_id and owner_id = test_owner;
    raise exception 'TEST FAILURE: invalid current scope was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Invalid current plan scope, variation or capacity' then raise; end if;
  end;

  begin
    update public.psp_releases set payload = payload - 'currentPlan'
      where id = test_id and owner_id = test_owner;
    raise exception 'TEST FAILURE: current plan was removed';
  exception when raise_exception then
    if sqlerrm <> 'Cannot silently remove a saved current plan' then raise; end if;
  end;

  begin
    update public.psp_releases set payload = jsonb_set(payload, '{establishedBaseline,release,scopeStoryPoints}', '240'::jsonb)
      where id = test_id and owner_id = test_owner;
    raise exception 'TEST FAILURE: frozen BL was changed';
  exception when raise_exception then
    if sqlerrm <> 'Established PSP baseline is immutable' then raise; end if;
  end;

  begin
    update public.psp_releases set payload = jsonb_set(payload, '{draft,release,scopeStoryPoints}', '240'::jsonb)
      where id = test_id and owner_id = test_owner;
    raise exception 'TEST FAILURE: frozen original draft was changed';
  exception when raise_exception then
    if sqlerrm <> 'Established PSP baseline is immutable' then raise; end if;
  end;

  select revision into saved_revision from public.psp_releases where id = test_id and owner_id = test_owner;
  if saved_revision <> 3 then
    raise exception 'A rejected write changed the release revision';
  end if;

  raise notice 'PASS: CF save, actuals, immutable BL and rollback checks';
end;
$$;

rollback;
