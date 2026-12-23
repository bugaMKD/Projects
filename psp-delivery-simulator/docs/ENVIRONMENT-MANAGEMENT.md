# PSP — Environment management

Status: environment separation implemented; final validation pending. Database-level recovery (ENV 1.4) deferred. This guide applies to the PSP Delivery Simulator, not other projects in the repository.

## 1. Architecture

One codebase (`bugaMKD/Projects`, app directory `psp-delivery-simulator`), two independent Supabase projects in West EU (Ireland), one Vercel project. The environments use independent authentication, data and credentials.

| Target | DEV | PROD |
|---|---|---|
| Supabase project | `psp-tool-dev` | `psp-tool` |
| Project reference | `dlxcwkeroaaksuawrnyy` | `wfhjdbhuxhinbqdowwav` |
| URL | `https://dlxcwkeroaaksuawrnyy.supabase.co` | `https://wfhjdbhuxhinbqdowwav.supabase.co` |
| Local Vite development | Yes | No |
| Vercel Preview / Development | Yes | No |
| Vercel Production (`main`) | No | Yes |
| Live E2E / API tests | Only through the verified guarded DEV harness | Never |
| CLI default link | Yes | No |

The Supabase Free plan is in use. The CLI version tested during setup was 3.2.0; verify commands against installed CLI help if upgraded. The CLI may describe both independent projects as `production`; always verify the actual project name and reference instead of that label.

## 2. Local development

From `C:\Projects\psp-delivery-simulator`, use the DEV project URL and DEV publishable key in `.env.local`:

```dotenv
VITE_SUPABASE_URL=https://dlxcwkeroaaksuawrnyy.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_WITH_DEV_KEY
```

Get the matching key from the DEV Supabase dashboard. The placeholder above is not a usable key. Never use a service-role key, secret key, database password or legacy anon key in this configuration. Vite exposes `VITE_` values to the browser. Publishable keys are designed for this; access control depends on authentication, RLS and database permissions.

```powershell
git check-ignore -- .env.local .env.prod-backup.local
npm run dev
```

Restart Vite after changing environment variables. Verify actual requests in browser DevTools (F12 > Network, filter `supabase.co`). Do not copy production values into the active local configuration. If retaining `.env.prod-backup.local`, keep it ignored and outside shared copies; preferably store the reference securely outside the repository. Never commit credentials, user passwords, tokens, dumps or real user data.

The signed-in sidebar shows an amber DEV badge for the approved development URL, UNKNOWN for an unrecognized URL, and no badge for PROD. This is informational only; it is not an authorization or testing control.

## 3. Vercel

Settings > Environment Variables: keep four Config entries, two for each target.

| Variable | Production | Preview and Development |
|---|---|---|
| `VITE_SUPABASE_URL` | PROD URL | DEV URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | PROD publishable key | DEV publishable key |

Keep the `VITE_` prefix. Ensure no branch-specific overrides point Preview at PROD. If a legacy Secret entry cannot be converted to Config, first verify both sets of values, then recreate the entry as Config; do not trigger builds while values are missing. Existing deployments retain their original build configuration. Never promote a DEV-configured Preview artifact directly to Production; build a new Production deployment with Production values.

After changes, verify a new Preview deployment from a feature branch and a Production deployment using network requests. Review historical Preview URLs built before separation (December 3, 2026); restrict or delete obsolete Preview deployments after checking their type, never delete Production deployments as part of this cleanup. Historical cleanup was not independently confirmed in this conversation and remains a verification item.

## 4. Authentication and data

DEV email confirmation is disabled to support dummy accounts (e.g. `dev.user1@example.com`). Use distinct synthetic accounts and passwords; no real production user credentials or authentication records in DEV. PROD authentication settings remain unchanged. Other authentication rate limits may still apply. RLS remains enabled on all five PSP tables.

Isolation acceptance: verify the actual host in local, Preview and Production; create a synthetic DEV release and confirm it appears in Preview for the same DEV account; confirm it is absent in PROD; delete it only in DEV and refresh Preview. Verify DEV-only and PROD-only accounts cannot authenticate in the opposite environment. Do not create or delete production releases as an isolation test.

## 5. Database migration procedure

Run commands from the PSP app root in PowerShell. Check the branch and local changes before starting. Never edit an already-applied migration to make a new schema change. Create a new uniquely timestamped SQL file in `supabase/migrations/` and review its contents. Avoid manual SQL Editor changes to remote schemas; read-only inspection is fine.

### Current migration state

| Migration | DEV | PROD |
|---|---|---|
| `20261119130000_create_psp_releases.sql` | Applied | Applied |
| `20261127160000_delivery_impact_audit.sql` | Applied | Applied |
| `20261130090000_consolidated_releases.sql` | Applied | Applied |
| `20261203140000_restrict_release_permissions.sql` | Applied | Pending |

The fourth migration removes TRUNCATE, TRIGGER and REFERENCES from authenticated users on `public.psp_releases`, retaining SELECT, INSERT, UPDATE and DELETE. DEV effective privileges were verified. PROD migration history for the second and third migrations was reconciled after manual SQL Editor execution; do not repeat that repair or rerun those migrations.

### Develop and validate in DEV

```powershell
npx supabase projects list
npx supabase migration list --remote=dlxcwkeroaaksuawrnyy
npx supabase db push --remote=dlxcwkeroaaksuawrnyy --dry-run
```

Stop if the target or pending migrations differ from expectations. A dry run lists planned migrations; it is not a SQL execution test. After review:

```powershell
npx supabase db push --remote=dlxcwkeroaaksuawrnyy
npx supabase migration list --remote=dlxcwkeroaaksuawrnyy
npm test
npm run build
```

Verify affected schema, function permissions, RLS and application behaviour using DEV accounts. Commit reviewed migrations and tests. If migration deployment fails, inspect actual state before retrying; never blindly repair migration history. Migration repair changes metadata, not schema, and is appropriate only after independently verifying the SQL has already been applied.

### Promote to PROD — gated, not currently authorized

The following is a future procedure, **not an instruction to run a production deployment now**. Require explicit approval, a verified backup and recovery procedure, successful DEV validation, and review of every pending migration. Check compatibility of database and app deployment order. Keep the CLI default link on DEV. Use explicit target references:

```powershell
npx supabase migration list --remote=wfhjdbhuxhinbqdowwav
npx supabase db push --remote=wfhjdbhuxhinbqdowwav --dry-run
```

Only after all gates pass, the authorized operator may run `npx supabase db push --remote=wfhjdbhuxhinbqdowwav`, checking the target and migration list at confirmation. Verify history, effective permissions and non-destructive production smoke checks afterwards. Git merge and Vercel application deployment do not themselves constitute database migration approval. Do not copy DEV data to PROD. Prefer a reviewed forward corrective migration over an improvised rollback; recovery decisions require explicit approval.

## 6. Automated testing safeguards (BMad)

`src/services/EnvironmentIdentification.ts` identifies the configured environment. `src/services/E2eEnvironmentGuard.ts` contains:

- `assertE2eEnvironment(url, publishableKey)`: throws unless the URL identifies the approved DEV project and the key has the expected publishable format. It cannot verify that the key belongs to that project.
- `assertE2eSupabaseRequestUrl(value)`: throws unless a Supabase request URL targets the approved DEV HTTPS host. This helper is for Supabase requests, not general browser navigation.

The guard unit tests are in `tests/e2e-environment-guard.test.mjs`. Local tests and build passed at ENV 1.6.2. The helpers alone do not enforce safety. The Playwright harness now integrates these guards and validates the running DEV app before allowing live traffic. The developer reported 40 passing Playwright tests (8 offline, 32 live DEV). Use only the guarded commands in [Testing and regression strategy](TESTING.md).

Mandatory harness acceptance gates:

1. Validate effective configuration before creating any remote client or starting live tests. Validate the real running app target, not merely the environment label or a separate `.env` file.
2. Use exclusively DEV test credentials and synthetic data. API clients must enforce the DEV allowlist before every request, including cleanup and setup. Fail on missing, malformed, unknown or PROD configuration.
3. Install browser network enforcement before navigation. Block unapproved Supabase targets, including PROD, and account for redirects, service workers, WebSockets and other network paths used by the harness. Do not rely solely on an initial URL or a UI badge. Restrict navigation and other network destinations as appropriate; enforce allowed destinations at each hop or disable redirects. If enforcement cannot be established, abort live tests.
4. Test rejection paths using mocks/offline requests; never send a real request to PROD to prove the guard works. Confirm no remote requests happen when preflight fails.
5. Keep existing `npm test` offline with respect to real PSP databases; run live E2E separately using an explicit command only after guard validation. Scope cleanup to test-owned DEV data. No reset of shared DEV or PROD without explicit approval.

Environment separation was integrated into the BMad testing branch. See [Testing and regression strategy](TESTING.md) for the maintained regression process and remaining coverage gaps.

## 7. Backup and recovery limitations

ENV 1.4 is deferred: Docker cannot be installed on the current workstation. No database-level recovery procedure has been verified. The existing PSP application export is useful but is not a complete database backup; do not assume it includes auth users, delivery-impact audit history, consolidated memberships, all schema or migration history. Store exports securely outside Git. Future work may use PostgreSQL client tools or a secured CI backup process, with encrypted storage and isolated restore validation. Never copy raw production authentication data into DEV. Sanitize any selected production data and preserve/remap ownership relationships as required.

The fourth security migration must remain pending in PROD until a reliable backup and recovery procedure is validated and promotion explicitly approved.

## 8. Troubleshooting

| Symptom | Action |
|---|---|
| Publishable key warning; no login page | Verify matching DEV URL and full `sb_publishable_` key in `.env.local`; restart Vite. |
| Email rate limit exceeded in DEV | Verify DEV email confirmation is disabled; use fresh dummy accounts and respect remaining auth rate limits. |
| DEV login fails in PROD | Expected for distinct accounts; verify target URL before any further attempt. |
| Preview connects to PROD | Stop testing; check Vercel environment assignments and overrides, rebuild Preview, review old deployments. |
| CLI shows unexpected target | Abort; check `projects list` and explicit `--remote` reference. |
| Unexpected pending migration | Stop and inspect actual database state and local SQL; never apply blindly. |
| E2E guard rejects configuration | Fix DEV config; never bypass the guard. |

## 9. Final acceptance and outstanding work

- ENV 1.6.1 and 1.6.2 committed; guard tests and build passed locally as reported.
- ENV 1.6.3/1.6.4: this document; review and commit.
- ENV 1.6.5: run regression tests/build, inspect staged changes and validate Preview before merging to main; verify Production uses PROD after deployment. No production SQL changes as part of this merge.
- Confirm historical Preview cleanup and record final isolation evidence (network targets, synthetic release test and auth isolation). Acceptance was reported generally, but individual results were not all independently supplied.
- ENV 1.4 deferred; fourth PROD migration pending.
- Live BMad E2E harness integrated; 40 Playwright tests passed as reported by the developer. The backup/recovery and production migration gates above remain open.
