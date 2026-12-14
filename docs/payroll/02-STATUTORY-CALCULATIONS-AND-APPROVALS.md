# Payroll Phase 2 — statutory calculations and approvals

**Date:** December 11, 2026
**Status:** Phase 2 foundation implemented and locally verified in part. PAYE/pension period posting remains deliberately disabled pending legal and business decisions and required year-to-date data. No commit, push, merge or deployment was made.

## What Phase 2 adds

- Added immutable, tenant-scoped, effective-dated statutory rule versions with jurisdiction, employee eligibility, taxable/pensionable/excluded components, calculation order, explicit decimal policy, source references, status and separate-review metadata.
- Added a blue-branded Payroll **Statutory rules** section to inspect rule versions and author source-backed drafts. Draft rules have no effect on payroll. Draft submission uses the platform’s existing approval workflow and a separate super-administrator reviewer.
- Extended the shared approval instance subject contract to support form submissions, payroll periods and statutory rule versions. Form approvals remain supported. Payroll reviewer decisions use the same approval instances, stage instances and append-only decisions, with payroll-only authorization, self-approval prevention and audit events.
- Added independently testable decimal-string annual PAYE and pension calculators. Calculators require approved/effective rules, source references, explicit decimal policy, and explicit employee relief/component eligibility. They use the existing Form Engine decimal evaluator; no financial JavaScript floating-point arithmetic is used.
- Rejection comments are required by both the payroll approval service and database RPC. Payroll rule submission/approval produces audit records, and statutory snapshots can be persisted on payroll periods.

## Legal and regulatory research

Primary sources reviewed:

- The [Nigeria Tax Act 2025, Act No. 7 (gazetted copy)](https://nass.gov.ng/documents/download/11249) states commencement on January 1, 2026. Its individual tax bands are 0% on the first ₦800,000; then 15%, 18%, 21%, 23%, and 25% across the succeeding statutory bands. It also sets out the minimum-wage exemption and relief provisions, including documented rent relief at 20% up to ₦500,000 and specified contribution/interest/insurance reliefs.
- The [Joint Revenue Board’s Personal Income Tax Guidelines 2026](https://www.jtb.gov.ng/assets/2026-pit-guidelines-TJG3n9-T.pdf) describe taxable emoluments after applicable reliefs and require employers to maintain cumulative year-to-date gross, reliefs/deductions, taxable emoluments, cumulative tax and current withheld/repaid. The JRB also states PAYE remittance is due within 10 days after month end in its [guideline announcement](https://www.jtb.gov.ng/media-center/jrb-releases-pit-guidelines-2026).
- The [Pension Reform Act 2014 hosted by PenCom](https://www.pencom.gov.ng/wp-content/uploads/2018/01/PRA_2014.pdf) provides the statutory minimum split for covered employees (employer 10%, employee 8%), identifies the contribution base, and provides a 20% minimum where the employer bears the full contribution. Eligibility depends on sector and organization/employee circumstances.
- PenCom’s [2023 FAQ](https://www.pencom.gov.ng/wp-content/uploads/2023/09/FREQUENTLY-ASKED-QUESTION-2023-Final.pdf) describes the 10%/8% split, while some older PenCom FAQ web material still refers to 7.5%/7.5%. The newer FAQ and Act were reviewed; the discrepancy reinforces the need for qualified review of employee categories and current interpretation before activation.

No rates or thresholds are preloaded as active rules. Synthetic test values are not payroll policy.

## Decisions still required before statutory payroll posting

1. Approve applicable tax jurisdiction/residence rules, employee categories, minimum-wage exemption treatment and the evidence required for each relief claim.
2. Approve PAYE monthly withholding methodology. Current JRB guidance requires cumulative year-to-date records; Phase 1 has no verified tax-year-to-date balances, previous remittances, residence/state data or evidence ledger. The annual liability calculator must not be treated as monthly payroll withholding.
3. Approve pension eligibility by employee/sector/organization size, the contractual pensionable base, full-employer-funding treatment and treatment of employer contributions. Do not assume every compensation item or worker is covered.
4. Approve which other deductions/contributions apply by jurisdiction and worker.
5. Approve rounding scale, mode and stage for each policy. The application requires an explicit decimal rule and invents no rounding choice.
6. Obtain qualified payroll/legal review of the rules and their effective dates before rule approval.

Until those decisions and authoritative inputs are available, the platform keeps statutory posting, statutory net pay, payroll period approval and finalization fail-closed. Existing Phase 1 draft gross/net/taxable estimates remain explicitly labeled estimates.

## Calculation and approval limitations

- `calculateAnnualPaye` computes an annual liability from an approved rule and explicitly evidence-verified relief inputs. It does not calculate monthly withholding or carry forward year-to-date tax.
- `calculatePension` calculates configured employee/employer contributions from explicitly classified components and eligibility. It is not yet connected to payroll period results.
- The payroll calculation flow does not yet combine PAYE, pension, other statutory components, net pay and employer cost, nor attach a statutory result breakdown to an employee result. Therefore statutory approval of a payroll period cannot be submitted through the UI: its database guard requires statutory status `calculated`, which no period calculation currently sets. This protects against treating draft estimates as legal results.
- The rule editor currently accepts structured JSON for the configuration payload. It provides rule status and source metadata but is not yet a guided tax-band/relief form.
- The approval queue includes payroll-period and statutory-rule subjects and supports approve/reject decisions. Period review remains blocked until authoritative statutory period calculations exist. Finalization, payment, payslips and contracts remain out of scope.
- The isolated database test exercises migration, rule draft persistence, approval linkage, role/tenant RLS, self-approval rejection, decision history and audit events. No hosted database, production data, live authentication or deployed system was used.

## Changed files for this Phase 2 work

- `apps/web/src/app/(platform)/approvals/page.tsx`
- `apps/web/src/app/(platform)/payroll/page.tsx`
- `apps/web/src/app/api/payroll/route.ts`
- `apps/web/src/lib/payroll/statutory-calculations.ts`
- `apps/web/src/lib/payroll/__tests__/statutory-calculations.test.ts`
- `apps/web/src/lib/payroll/contracts.ts`
- `apps/web/src/lib/repositories/approval-repository.ts`
- `apps/web/src/lib/repositories/supabase/supabase-approval-repository.ts`
- `apps/web/src/lib/repositories/supabase/supabase-payroll-repository.ts`
- `apps/web/src/lib/services/approval-service.ts`
- `apps/web/src/lib/services/payroll-service.ts`
- `apps/web/src/lib/services/server-form-service.ts`
- `apps/web/src/lib/services/server-payroll-service.ts`
- `apps/web/src/lib/services/__tests__/payroll-service.test.ts`
- `packages/types/src/database.ts`
- `packages/types/src/payroll.ts`
- `supabase/migrations/20261211000000_payroll_phase2_statutory_and_workflow.sql`
- `supabase/tests/fixtures/payroll_platform.sql`
- `supabase/tests/payroll_foundation.sql`
- `supabase/tests/payroll_phase2.sql`
- `tools/test-payroll-database.ps1`
- `tools/payroll-foundation-browser.cjs`
- `docs/payroll/02-STATUTORY-CALCULATIONS-AND-APPROVALS.md`
- `docs/payroll/qa/payroll-draft-desktop.png` (regenerated by smoke harness)
- `docs/payroll/qa/payroll-profiles-mobile.png` (regenerated by smoke harness)

Other modified/untracked files shown below predate or are outside this Phase 2 change. The captured baseline contained 75 paths. The browser smoke harness regenerated the two pre-existing Phase 1 screenshots in `docs/payroll/qa/`; their original bytes were not backed up, so those two prior untracked assets were overwritten by verification. The other 60 baseline paths retained their original SHA-256 hashes. The remaining baseline changes are targeted payroll/approval/type/test files listed above.

## Verification

Runtime: Node.js v22.24.0, pnpm 12.23.0, Vitest 2.1.9, PostgreSQL 17.12 (disposable Docker container).

- Focused Node 22 tests: `vitest run src/lib/payroll/__tests__/statutory-calculations.test.ts src/lib/services/__tests__/approval-service.test.ts src/lib/services/__tests__/payroll-service.test.ts src/app/api/payroll/__tests__/route.test.ts src/app/api/approvals/__tests__/route.test.ts --maxWorkers=1 --minWorkers=1` — **PASS, 5 files, 58 tests**.
- Isolated DB: `powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\test-payroll-database.ps1` — **PASS, Phase 1: 46 SQL assertions; Phase 2: 9 SQL assertions; PostgreSQL 17.12.** The Phase 1 fixture was corrected to bypass only its history trigger while setting up the synthetic finalized-row fixture, then re-enables the trigger before assertions.
- Browser smoke: `node tools/payroll-foundation-browser.cjs` — **PASS, 17 checks**, Chrome under Node 22, synthetic loopback session and memory repository. It verifies the existing Payroll page/API flow and blue UI; it does not test hosted auth or statutory posting.
- TypeScript: `tsc --project apps/web/tsconfig.json --noEmit --incremental false` — **PASS**.
- TypeScript: `tsc --project packages/types/tsconfig.json --noEmit --incremental false` — **PASS**.
- `git diff --check` — **PASS** (existing LF-to-CRLF warnings may be reported on unrelated `permissions.ts` and `pnpm-lock.yaml`).
- Not run: production build, hosted end-to-end tests, statutory period calculation tests (period posting is deliberately disabled), Form Builder suites unrelated to this task.

## Exact final Git status

Branch: feat/form-builder-ux-redesign
HEAD: 5db1cfac55f25d0e7625cce0d6bafca2872244ad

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
?? apps/web/src/lib/payroll/__tests__/statutory-calculations.test.ts
?? apps/web/src/lib/payroll/calculation.ts
?? apps/web/src/lib/payroll/contracts.ts
?? apps/web/src/lib/payroll/statutory-calculations.ts
?? apps/web/src/lib/repositories/supabase/supabase-payroll-repository.ts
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
?? supabase/tests/fixtures/payroll_platform.sql
?? supabase/tests/payroll_foundation.sql
?? supabase/tests/payroll_phase2.sql
?? tools/payroll-foundation-browser.cjs
?? tools/stage4b-feasibility/feasibility.test.mjs
?? tools/stage4b-feasibility/preflight.mjs
?? tools/stage4b-feasibility/result-binding.mjs
?? tools/test-payroll-database.ps1
