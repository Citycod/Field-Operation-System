# Payroll Phase 3 — monthly statutory integration

**Status (December 13, 2026):** The Phase 3 technical pipeline passes local end-to-end service/repository/PostgREST/PostgreSQL verification under Node 22, as well as SQL, unit, typecheck and synthetic browser checks. The six pending repository migrations were subsequently applied to the user-authorized hosted Supabase project and verified in the migration ledger and REST schema cache. Real statutory policies still require qualified approval before live payroll use. No commit, push or merge was made.

## Current Phase 3 integration

- The server `PayrollService.assessStatutory` recomputes the existing draft calculation, compares its source hash, resolves prior YTD from approved employee results, selects exactly one approved/effective PAYE and pension rule per employee, runs the shared decimal monthly calculator once, then passes the result to a transactional repository writer. Browser-supplied totals are ignored.
- Employee statutory input versions are stored by organization, payroll period, employee, draft hash and version. A different payroll administrator must verify the latest version. Verified content is immutable. A changed draft hash invalidates prior input versions. Opening YTD balances require explicit sourced values, including zeros; approved in-platform history takes precedence and cannot be overridden by an opening balance.
- `20261212000000_payroll_phase3_monthly_statutory.sql` adds RLS-scoped input storage and a service-role-only transactional RPC. The RPC checks period revision/hash, compensation source set, verified input IDs and versions, approved effective rule versions, YTD source snapshots, employee reconciliation and period totals. Results, period totals/status, rule versions and audit event commit together. A failed audit rolls the entire write back.
- The existing shared approval workflow handles period submission. A database guard checks statutory status, employee count, stored breakdowns, net reconciliation and current rule approval/effective dates before review or approval. Phase 1 draft recalculation clears previous statutory status. Reviewed results remain immutable.
- The blue Payroll page now supports employee input authoring, separate verification, statutory assessment, reviewer submission, period totals and employee breakdowns. Additional approved statutory deduction/contribution rules block assessment until a monthly calculator exists; they cannot silently contribute zero.
- The calculator records tax year, exact verified input version, YTD source, PAYE and pension rule identifiers/versions, decimal policies, relief evidence, taxable earnings, deductions, net pay and employer cost. An approved refund may carry forward only when its negative withholding reconciles to the prior cumulative balance and the approved refund treatment is recorded.

### Remaining release limits

The local end-to-end check below uses the real payroll service and Supabase repository against disposable PostgreSQL through PostgREST. Hosted migrations are now installed, but a full signed-in browser-to-hosted-payroll write/read cycle has not been executed. No real Nigerian rates, employer tax policy, relief evidence, pension eligibility, other statutory components, or monthly withholding/refund policy were approved or activated by this work. The supported PAYE method remains the explicitly approved `cumulative_annual_liability` contract; `annualized_current_period` still fails closed. Payroll finalization, payment, payslips and contracts remain disabled. Historical correction after a later approved payroll is rejected pending a reviewed correction process.

## Initial work and changes made

The initial Phase 3 work added `apps/web/src/lib/payroll/monthly-statutory.ts` and its focused test. The first continuation corrected undeclared identifiers and a result breakdown type error, added tenant and YTD self-reference rejection, and corrected the synthetic PAYE test expectation from 28,000 to 13,600. The synthetic cumulative tax is 333,600 and prior PAYE withheld is 320,000.

The first continuation added a pure resolver for prior YTD values from tenant-scoped, approved statutory payroll result snapshots. It rejects duplicate periods, foreign tenant/employee records, incomplete prior snapshots, and a later approved period that would make a historical recalculation unsafe. It returns no YTD value when there is no prior approved source. Its focused regression test was later executed under Node 22.

That continuation hardened the resolver to inspect every supplied prior approved snapshot, require its statutory-calculated marker and decimal relief values, and reject inconsistent cumulative gross or PAYE. The later approved-refund exception is described above. The blue Payroll detail view displays the period's statutory status and the reason review remains blocked when statutory results have not been assessed.

## Intended calculation method

The draft calculator accepts an approved `cumulative_annual_liability` PAYE rule, explicit previous YTD gross/reliefs/PAYE, current classified taxable earnings, and current documented reliefs. It calls the existing annual PAYE calculator on the cumulative position and subtracts prior withheld PAYE. It rejects unsupported annualized monthly projection and negative tax adjustment without an approved treatment. It calls the existing pension calculator with explicitly pensionable compensation components, then separates employee deductions from employer cost. Money arithmetic uses the shared Form Engine decimal evaluator.

The [Joint Revenue Board Personal Income Tax Guidelines 2026](https://www.jtb.gov.ng/assets/2026-pit-guidelines-TJG3n9-T.pdf) require employers to record cumulative gross, eligible reliefs, taxable emoluments, cumulative tax, and current tax withheld or repaid. The draft method is a configurable software contract; its application to an employer's monthly PAYE remains subject to approved payroll policy.

## Prior gap and current boundary

At the start of this continuation, the calculator and resolver were disconnected from service, API, persistence and review. Those connections now exist as described above. YTD comes from immutable approved payroll result snapshots or a separately verified, sourced opening balance for an employee's first in-platform period. The application still requires qualified business/legal approval for jurisdiction, eligibility, relief evidence, pensionable components, rounding, withholding/refund treatment and any additional statutory component. No rates have been activated by this work.

The earlier Node 22 test execution was rejected by automatic approval review because a usage limit prevented review. Following the owner's renewed authorization, focused test execution was approved. The only installed `node` command in the accessible environment reports **v26.13.1**, so these results do not establish the requested Node 22 compatibility.

## Verification on December 12, 2026

All Vitest commands used `node node_modules/vitest/vitest.mjs run` with `--maxWorkers=1 --minWorkers=1` in the named package directory:

| Directory | Test files | Result |
| --- | --- | --- |
| `apps/web` | `src/lib/payroll/__tests__/monthly-statutory.test.ts`, `statutory-calculations.test.ts`, `src/lib/services/__tests__/payroll-service.test.ts`, `approval-service.test.ts`, `src/app/api/payroll/__tests__/route.test.ts`, `src/app/api/approvals/__tests__/route.test.ts` | 6 files, 64 passed |
| `apps/web` | `src/lib/services/__tests__/submission-service.test.ts`, `form-service.test.ts`, `server-audit-wiring.test.ts`, `src/lib/repositories/supabase/__tests__/supabase-server-audit-writer.test.ts` | 4 files, 87 passed |
| `packages/form-engine` | `advanced-calculations.test.ts`, `calculation-evaluator.test.ts`, `formula-evaluator.test.ts`, `rules-validation.test.ts`, `validation.test.ts`, `hardening.test.ts` under `src/__tests__/` | 6 files, 122 passed |
| `packages/form-renderer` | `calculation-ordering.test.tsx`, `renderer-rules.test.tsx`, `renderer.test.tsx` under `src/__tests__/` | 3 files, 43 passed |
| `packages/form-builder` | `calculation-ux.test.tsx`, `dropdown-formula-lookup.test.tsx`, `ux-redesign.test.tsx`, `builder.test.tsx` under `src/__tests__/` | 4 files, 42 passed |

**Total:** 358 passed, 0 failed in the executed suites. The focused six-test monthly suite was also run separately and passed before the combined run. An initial non-escalated combined run could not read the Vitest config; the approved rerun succeeded.

Sequential TypeScript commands were `node node_modules/typescript/bin/tsc --project <project>/tsconfig.json --noEmit --incremental false` for `packages/types`, `packages/form-engine`, `packages/form-renderer`, `packages/form-builder`, and `apps/web`. The first four passed. The first web check found TS7053 in the new monthly totals mapping; this was corrected by using a typed constant key list, and the web check then passed. `git diff --check` passed with only existing LF-to-CRLF notices for `permissions.ts` and `pnpm-lock.yaml`.

The isolated database command `powershell -NoProfile -ExecutionPolicy Bypass -File .\\tools\\test-payroll-database.ps1` could not start: Docker Desktop's Linux engine pipe was unavailable. No SQL assertions ran. The original browser harness was rejected by automatic approval review because it regenerated two existing untracked QA screenshots. At the owner's direction, the harness was changed to skip screenshot writing by default; optional `--capture-screenshots` now writes into a new UUID run directory. `node --check tools/payroll-foundation-browser.cjs` passed. `node tools/payroll-foundation-browser.cjs` then **passed 17 Chrome checks** using a synthetic loopback session and memory repository under Node v26.13.1. The original screenshot SHA-256 values were identical before and after: desktop `677DE3811A78E90449BD5740C8A06A8FCCA1F3199E8E5992BF2EE6FBE0C790F0`, mobile `236586EE25C208F629C99265482AB0C6821AD89CF8DA5CD865D595CEFEC4C7C9`. This browser smoke check does not exercise the Phase 3 statutory pipeline. Missing service/database integration and unavailable SQL verification mean Phase 3 completion criteria are **not satisfied**.

## Final local verification on December 13, 2026

Node.js **v22.24.0** was downloaded from the official `nodejs.org/dist/v22.24.0/win-x64/node.exe` release into the temporary directory. Its SHA-256, `f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825`, matched the official release manifest. The binary was run directly as `$node22Path` without changing the installed Node 26 runtime.

All Vitest commands used `& $node22Path node_modules/vitest/vitest.mjs run <listed files> --maxWorkers=1 --minWorkers=1`, with the package directory as working directory:

| Directory and files | Result |
| --- | --- |
| `apps/web`: `src/lib/payroll/__tests__/{monthly-statutory,statutory-calculations}.test.ts`; `src/lib/services/__tests__/{payroll-phase3-service,payroll-service,approval-service,submission-service,form-service,server-audit-wiring}.test.ts`; `src/app/api/{payroll,approvals}/__tests__/route.test.ts`; `src/lib/repositories/supabase/__tests__/supabase-server-audit-writer.test.ts` | **11 files, 155 passed** |
| `packages/form-engine`: `src/__tests__/{advanced-calculations,calculation-evaluator,formula-evaluator,rules-validation,validation,hardening}.test.ts` | **6 files, 122 passed** |
| `packages/form-renderer`: `src/__tests__/{calculation-ordering,renderer-rules,renderer}.test.tsx` | **3 files, 43 passed** |
| `packages/form-builder`: `src/__tests__/{calculation-ux,dropdown-formula-lookup,ux-redesign,builder}.test.tsx` | **4 files, 42 passed** |

**Vitest total: 362 passed, 0 failed in the final executed suites.** Each of the five TypeScript projects (`packages/types`, `packages/form-engine`, `packages/form-renderer`, `packages/form-builder`, `apps/web`) passed `& $node22Path node_modules/typescript/bin/tsc --project <project>/tsconfig.json --noEmit --incremental false`. An intermediate web typecheck caught a synthetic test-fixture cast, which was corrected before the final pass.

The isolated command `powershell -NoProfile -ExecutionPolicy Bypass -File .\\tools\\test-payroll-database.ps1` passed on disposable PostgreSQL **17.12**: **46 Phase 1, 9 Phase 2 and 18 Phase 3 SQL assertions**. Phase 3 assertions cover tenant RLS, separate input verification, stale draft rejection, forged YTD/total rejection, rollback on audit failure, atomic statutory result persistence, repeated-commit rejection, shared workflow submission and immutable reviewed results. The container was removed by the test runner.

`& $node22Path tools/payroll-foundation-browser.cjs` passed **23 Chrome checks**, including the new input, verification and statutory assessment path through the actual page, API and service with synthetic session and memory repository. Screenshot writing remained disabled. The existing QA screenshot SHA-256 values stayed `677DE3811A78E90449BD5740C8A06A8FCCA1F3199E8E5992BF2EE6FBE0C790F0` (desktop) and `236586EE25C208F629C99265482AB0C6821AD89CF8DA5CD865D595CEFEC4C7C9` (mobile). `git diff --check` passed with only existing line-ending notices.

The Node 22 and SQL tests verify local compatibility and database behavior. The browser uses memory storage, and the SQL tests invoke RPCs directly. The local service-to-PostgREST/PostgreSQL check that subsequently closed this gap is recorded below.

## Changed files in this continuation

- `apps/web/src/lib/payroll/monthly-statutory.ts`
- `apps/web/src/lib/payroll/__tests__/monthly-statutory.test.ts`
- `apps/web/src/app/(platform)/payroll/page.tsx`
- `apps/web/src/app/api/payroll/route.ts`
- `apps/web/src/lib/payroll/contracts.ts`
- `apps/web/src/lib/repositories/supabase/supabase-payroll-repository.ts`
- `apps/web/src/lib/services/payroll-service.ts`
- `apps/web/src/lib/services/__tests__/payroll-phase3-service.test.ts`
- `packages/types/src/payroll.ts`
- `packages/types/src/database.ts`
- `supabase/migrations/20261212000000_payroll_phase3_monthly_statutory.sql`
- `supabase/tests/payroll_phase3.sql`
- `tools/test-payroll-database.ps1`
- `tools/payroll-foundation-browser.cjs`
- `docs/payroll/03-MONTHLY-STATUTORY-INTEGRATION.md`

The existing uncommitted work and payroll QA screenshots were left in place. No screenshot was regenerated during this continuation.

## Exact Git status

Branch: feat/form-builder-ux-redesign
HEAD: 5db1cfac55f25d0e7625cce0d6bafca2872244ad

```text
 M apps/web/src/app/(platform)/approvals/page.tsx
 M apps/web/src/components/navigation/sidebar.tsx
 M apps/web/src/lib/permissions/permissions.ts
 M apps/web/src/lib/repositories/approval-repository.ts
 M apps/web/src/lib/repositories/supabase/supabase-approval-repository.ts
 M apps/web/src/lib/services/__tests__/submission-service.test.ts
 M apps/web/src/lib/services/approval-service.ts
 M apps/web/src/lib/services/server-form-service.ts
 M apps/web/src/lib/services/submission-service.ts
 M packages/form-builder/src/calculation-builder.tsx
 M packages/form-builder/src/form-builder.tsx
 M packages/form-builder/src/styles.css
 M packages/form-builder/src/validation-diagnostics.ts
 M packages/form-engine/package.json
 M packages/form-engine/src/rules/calculation-evaluator.ts
 M packages/form-engine/src/rules/index.ts
 M packages/form-engine/src/schema/fields.ts
 M packages/form-engine/src/validation/draft-validator.ts
 M packages/form-engine/src/validation/publish-validator.ts
 M packages/form-engine/src/validation/rules-validator.ts
 M packages/form-renderer/src/__tests__/renderer-rules.test.tsx
 M packages/form-renderer/src/fields.tsx
 M packages/form-renderer/src/form-renderer.tsx
 M packages/form-renderer/src/model.ts
 M packages/form-renderer/src/tabs.tsx
 M packages/types/src/auth.ts
 M packages/types/src/database.ts
 M packages/types/src/index.ts
 M pnpm-lock.yaml
?? "Field Workforce & Operations Management Platform (1).html"
?? "Field Workforce & Operations Management Platform.html"
?? PLATFORM_OVERVIEW.md
?? THIRD_PARTY_NOTICES.md
?? apps/web/src/app/(platform)/payroll/page.tsx
?? apps/web/src/app/api/payroll/__tests__/route.test.ts
?? apps/web/src/app/api/payroll/route.ts
?? apps/web/src/lib/payroll/__tests__/monthly-statutory.test.ts
?? apps/web/src/lib/payroll/__tests__/statutory-calculations.test.ts
?? apps/web/src/lib/payroll/calculation.ts
?? apps/web/src/lib/payroll/contracts.ts
?? apps/web/src/lib/payroll/monthly-statutory.ts
?? apps/web/src/lib/payroll/statutory-calculations.ts
?? apps/web/src/lib/repositories/supabase/supabase-payroll-repository.ts
?? apps/web/src/lib/services/__tests__/payroll-phase3-service.test.ts
?? apps/web/src/lib/services/__tests__/payroll-service.test.ts
?? apps/web/src/lib/services/payroll-service.ts
?? apps/web/src/lib/services/server-payroll-service.ts
?? docs/form-builder/10-PAYROLL-CALCULATIONS-GAP-ANALYSIS.md
?? docs/form-builder/11-STAGE2-CALCULATION-CONTRACTS.md
?? docs/form-builder/12-STAGE3-CALCULATION-UX.md
?? docs/form-builder/13-STAGE4A-RUNTIME-ARCHITECTURE.md
?? docs/form-builder/14-STAGE4B-FEASIBILITY.md
?? docs/form-builder/15-CALCULATION-ENGINE-VERIFICATION.md
?? docs/form-builder/16-CALCULATION-DEFECT-FIXES.md
?? docs/form-builder/stage3-qa/builder-1024.png
?? docs/form-builder/stage3-qa/builder-390.png
?? docs/form-builder/stage3-qa/calculation-test.png
?? docs/form-builder/stage3-qa/desktop-builder.png
?? docs/form-builder/stage3-qa/grid-row-calculation.png
?? docs/form-builder/stage3-qa/inspector-390.png
?? docs/form-builder/stage3-qa/inspector-768.png
?? docs/form-builder/stage3-qa/renderer-preview.png
?? docs/payroll/01-PAYROLL-FOUNDATION-IMPLEMENTATION.md
?? docs/payroll/02-STATUTORY-CALCULATIONS-AND-APPROVALS.md
?? docs/payroll/03-MONTHLY-STATUTORY-INTEGRATION.md
?? docs/payroll/qa/payroll-draft-desktop.png
?? docs/payroll/qa/payroll-profiles-mobile.png
?? packages/form-builder/src/__tests__/calculation-ux.test.tsx
?? packages/form-builder/src/advanced-calculation-editor.tsx
?? packages/form-builder/src/calculation-authoring.ts
?? packages/form-builder/tests/calculation-evidence.cjs
?? packages/form-builder/tests/calculation-evidence.tsx
?? packages/form-engine/src/__tests__/advanced-calculations.test.ts
?? packages/form-engine/src/rules/advanced-expression.ts
?? packages/form-engine/src/rules/schema-calculations.ts
?? packages/form-engine/src/schema/calculation-contracts.ts
?? packages/form-renderer/src/__tests__/calculation-ordering.test.tsx
?? packages/form-renderer/src/calculation-state.ts
?? packages/types/src/payroll.ts
?? supabase/migrations/20261210000000_payroll_foundation.sql
?? supabase/migrations/20261211000000_payroll_phase2_statutory_and_workflow.sql
?? supabase/migrations/20261212000000_payroll_phase3_monthly_statutory.sql
?? supabase/tests/fixtures/payroll_platform.sql
?? supabase/tests/payroll_foundation.sql
?? supabase/tests/payroll_phase2.sql
?? supabase/tests/payroll_phase3.sql
?? tools/payroll-foundation-browser.cjs
?? tools/stage4b-feasibility/feasibility.test.mjs
?? tools/stage4b-feasibility/preflight.mjs
?? tools/stage4b-feasibility/result-binding.mjs
?? tools/test-payroll-database.ps1
```

## Local service-to-database end-to-end verification — December 13, 2026

The remaining local integration gap was closed with a **disposable synthetic** PostgREST/PostgreSQL stack. `tools/test-payroll-service-integration.ps1` creates a private Docker network, a memory-limited PostgreSQL 17 container with temporary storage, and a memory-limited PostgREST 12.2.12 container whose API binds only to `127.0.0.1`. It applies the actual platform audit functions and all three payroll migrations, loads synthetic test identities and already-approved synthetic statutory rules, runs the Node 22 harness, and removes the containers and network in `finally`. The synthetic rule approval outcomes are fixture setup; the existing Phase 2 SQL assertions separately verify rule approval transitions. No hosted data or saved QA screenshot is touched.

`tools/payroll-service-postgrest.cjs` bundles the **actual** `PayrollService` and `SupabasePayrollRepository`, uses Supabase JS clients over a loopback path adapter to the local PostgREST endpoint, and checks real database persistence and access control. The injected membership and organization facades read the disposable platform tables and a test-only roster RPC; they are not the production repository classes. The service-role token has no user ID, matching the production admin client, while the authenticated reader carries a synthetic maker identity. The check covers profile save, period creation, draft calculation/result readback, statutory input version save, independent reviewer verification, statutory assessment and result readback, shared period review RPC linkage, employee RLS invisibility, and denial of authenticated access to the service-role writer. It does not exercise the full Next.js HTTP route or hosted Supabase Auth.

**Command:** `powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\test-payroll-service-integration.ps1`
**Result:** **11 checks passed, 0 failed** under **Node.js v22.24.0**. The disposable containers and network were removed. Initial harness runs exposed missing minimal-fixture service-role grants, a PostgREST JWT claim representation difference, a PostgreSQL readiness race, and a synthetic service token incorrectly carrying the maker ID. These were corrected in the **test fixture/harness only**; no product calculation or migration behavior was changed.

Files added for this verification: `supabase/tests/fixtures/payroll_integration_seed.sql`, `tools/test-payroll-service-integration.ps1`, and `tools/payroll-service-postgrest.cjs`. This report was updated. Previous QA screenshots and unrelated uncommitted work were preserved. Real statutory rates and employer policy still require qualified approval before any live payroll use; a hosted deployment and hosted smoke check remain pending and were not performed.

## Hosted schema installation — December 13, 2026

At the owner's explicit direction, the configured hosted Supabase project was used. Its migration ledger initially held 12 versions ending at `20261113090000`; the payroll REST table was absent (HTTP 404). The project had seven forms, zero submissions, zero approval instances, and no completed backup listed by the hosted backup API. An automatic review rejected exporting a schema snapshot to a persistent local file; no such export was made. An initial migration attempt was also rejected because the earlier request did not clearly authorize a hosted schema deployment. The owner then explicitly authorized applying all necessary hosted schema and migrations.

`powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\apply-hosted-payroll-migrations.ps1` applied these six repository migrations in order, with each migration and its ledger entry in one transaction and a 10-second lock timeout:

1. `20261126000000_workflow_approval_runtime.sql`
2. `20261128000000_phase9_audit_log_coverage.sql`
3. `20261202000000_phase9_public_submission_atomic_rpc.sql`
4. `20261210000000_payroll_foundation.sql`
5. `20261211000000_payroll_phase2_statutory_and_workflow.sql`
6. `20261212000000_payroll_phase3_monthly_statutory.sql`

**Result:** all six reported `APPLIED`; the hosted ledger has **18** versions. The five payroll tables and three payroll write RPCs are present. `payroll_periods` contains **zero** rows. A zero-row Supabase REST request for `payroll_periods` returned **HTTP 200**, confirming its schema cache recognizes the table. The local Next.js server was restarted with the existing service-role key inherited only by the server process; the key was not written to `apps/web/.env.local` or logged. `http://localhost:3000/login` returned HTTP 200. The signed-in Payroll page has not been verified with the owner's browser session, so no successful hosted payroll interaction is claimed.

The Payroll GET route now constructs a tenant-RLS reader without a privileged admin key; writes still require the server-only admin key. Focused Payroll route tests passed **11/11** under Node **22.24.0**, and the web TypeScript check passed. No payroll rows or statutory rules were seeded into the hosted project. Existing QA screenshot hashes and unrelated uncommitted work were preserved.
