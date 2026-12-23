# PSP — Testing and regression strategy

## Regression baseline (E2E 5.0, 23 December 2026)

The developer reported 40 passing Playwright tests: 8 offline and 32 live DEV.
The following is the maintained scenario inventory, not a percentage of product
requirements or source-code coverage.

| Suite | Tests | Coverage |
|---|---:|---|
| Offline safety and smoke (`tests/e2e/`) | 8 | DEV preflight, PROD/unknown rejection, browser network enforcement, redirects, WebSockets, local workspace |
| Authentication (`tests/e2e-live/auth.spec.ts`) | 1 | Dedicated DEV user sign-in and sign-out |
| Release management (`release-management.spec.ts`) | 6 | Create, reopen, duplicate, delete, unsaved changes and release isolation |
| Baseline (`baseline.spec.ts`) | 6 | Scope, historical productivity, future capacity, validation, establish and immutable persistence |
| Actual sprint delivery (`actual-sprint-delivery.spec.ts`) | 6 | Entry, correction, discard, capacity balance, cumulative actuals and delivery beyond BL |
| Delivery impacts (`delivery-impact.spec.ts`) | 6 | Create, validation, throughput, blocked scope, independent flags, archive/restore/audit |
| Consolidated releases (`consolidated-releases.spec.ts`) | 7 | Composition, independent aggregate forecast, aligned actuals, shared impacts, source changes, persistence, safe deletion |
| Total | 40 | 8 offline + 32 live DEV |

The existing Node test suite (`tests/*.test.mjs`) remains essential: it exercises
business functions, numerical regressions, model validation, repository contracts
and UI contracts. The 40 count does not include those tests. A source contract
test or a browser happy path does not prove database isolation or recovery.

## Local execution (PowerShell, PSP app directory)

Install with `npm ci` and install the browser once with
`npx playwright install chromium`. Use the same supported Node 26 line as CI.

```powershell
npm test
npm run build
npm run test:e2e
npm run test:e2e:live
```

The live command includes the 8 offline tests, then the 32 live tests.
The local Vite DEV URL and publishable key belong in ignored `.env.local`;
dedicated DEV account credentials belong in ignored `.env.e2e.local`.
See [Environment management](ENVIRONMENT-MANAGEMENT.md). Never use production
credentials, service-role keys or real user data. The offline suite also
requires an approved DEV URL and a publishable-format key for preflight; the
automatic CI workflow uses a deliberately unusable synthetic key and no account.

Example focused invocation (does not run the offline suite first):

```powershell
npx playwright test --config=playwright.live.config.ts --grep "E04"
```

The guarded live harness verifies effective Vite configuration before enabling
DEV requests, denies unapproved destinations, rejects redirects and closes
WebSockets. It uses one worker, no retries, no stored auth state, and no
trace/video/screenshots. Tests create unique synthetic releases and clean them
up by exact name; consolidated parents are removed before their source releases.
On a failure, inspect the test-owned DEV data before retrying; never reset a
shared database to clean up. Treat Playwright failure context as potentially
sensitive; do not commit it or publish it.

## Continuous integration

The root workflow `.github/workflows/psp-regression.yml` runs on PSP changes
pushed to branches, relevant pull requests, and explicit workflow dispatch.
It runs the Node suite, build and all eight existing offline browser tests on
Ubuntu with Node 26. It does not invoke the live config, use any PSP secrets,
deploy an artifact, or apply a database migration. The synthetic key is not a
usable Supabase credential. Keep workflow permissions read-only.

Live DEV regression remains an explicit local release gate. Before merging a
feature, run the full live suite and repeat if behavior or test harness changed.
A future protected live CI job must use dedicated DEV-only secrets, serialized
execution, verified preflight and cleanup, and no PROD access. Do not run live
tests from untrusted pull-request code or upload their failure artifacts.

## Definition of done for PSP changes

- New functionality includes appropriate unit, contract and/or E2E scenarios;
  check relevant existing tests and add regression tests for fixed defects.
- Run `npm test`, `npm run build`, and the complete guarded live regression
  command before merge; repeat E2E when new tests or the harness change.
- Investigate failures without weakening assertions, adding blind retries or
  changing unrelated product behavior.
- Review the exact Git diff; commit only intended source, tests, documentation
  and configuration. Never commit env files, credentials, backups or reports.
- Check the PSP CI result, validate Vercel Preview against DEV, and review
  production compatibility before merging. Production SQL is a separate gate.
- Check the production deployment using a non-destructive smoke check after
  merge. Do not run live regression tests against production.

## Deferred coverage and risk

The E2E functional baseline is sufficient to resume feature development, not a
claim of exhaustive test coverage. Prioritize remaining work as follows:

| Priority | Gap / risk | Treatment |
|---|---|---|
| High | Real database cross-account RLS/authorization, ownership and direct API negative paths | Add dedicated DEV-only integration tests before broadening access or handling sensitive data. No destructive PROD probes. |
| High | Database backup and verified isolated restore, including auth/ownership and audit history | Separate environment recovery task; application export is not a DB backup. Existing pending PROD security migration remains gated. |
| Medium | Shared-impact multi-release partial writes, concurrent editing and stale revisions | Exercise controlled DEV conflict and recovery scenarios. No automatic blind retry. |
| Medium | Account registration, invalid authentication and session expiry | Add live scenarios when changing auth behavior; avoid rate-limit abuse. |
| Medium | Backup export/verification and recovery UX | Add browser coverage when changing this flow; existing lower-level tests remain. |
| Medium | Cross-browser/mobile behavior and accessibility | Expand beyond the current desktop Chromium configuration as needed. |
| Feature | Deletion of a completed sprint entry | Not implemented in this testing cycle; define behavior and add tests in its own feature branch. |

No new production migration or backup/restore procedure is authorized by this
document. Maintain the coverage inventory as scenarios are added.
