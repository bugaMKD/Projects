# PSP Current Forecast — Iteration 1: persistence foundation

## Agreed model
- Established BL (original scope, variation, team, historical productivity and forecast lines) is immutable.
- Current plan contains only scope, forecast variation and future team members/capacity. Name and historical productivity remain in the BL.
- An absent currentPlan means "inherit the BL". No read-time writes, backfill or schema version upgrade are necessary.
- Explicitly saving changes materializes currentPlan in the existing release JSONB. A saved plan cannot silently be removed.
- Actual results remain independent. Positive current scope can be lower than actual delivered; actuals are never truncated. Zero capacity is allowed and may make CF not forecastable.
- The later CF calculation will begin at the latest completed sprint and include forecast-enabled delivery impacts directly, not as a third standalone forecast. The original BL remains untouched.

## Database
New migration: `supabase/migrations/20261224120000_add_current_release_plan.sql`.
It preserves existing RLS, release identity, original draft/BL and revision checks. It adds validation of the optional currentPlan on insert/update and permits changes to that field only.

Apply and verify in DEV before enabling the UI. Never apply to PROD during feature work. Check the linked project is DEV before running any migration command; do not blindly push other pending migrations. The SQL smoke test `tools/verify-current-plan-dev.sql` can be executed in DEV after migration; it uses a unique temporary release and rolls back all writes. It verifies trigger behavior, not RLS. Full app live E2E follows later.

## Scope of this commit
Model, repository validation, migration and tests only. No UI or CF calculation switches, no production changes, no backfill. Existing BL behaviour and data remain intact.
