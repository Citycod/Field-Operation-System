# Payroll foundation — Phase 1 implementation report

**Date:** December 10, 2026
**Status:** Phase 1 implementation and local verification complete. This report does not certify a production deployment. No commit, push, merge or deployment was made.

## Scope delivered

Added a tenant-scoped payroll foundation to the existing platform, reusing its authenticated users, organization memberships, roles, Supabase conventions, form calculation engine and audit writer. Payroll identities link to existing organization memberships; this change does not create a duplicate employee or user directory.

The blue-branded Payroll page supports compensation profile management and monthly NGN draft payroll periods. Compensation is versioned with effective dates and explicit employment/eligibility state. A draft run uses the existing shared Form Engine calculation evaluator with decimal string inputs. It produces gross pay, employee deductions, employer contributions, a **draft taxable estimate** and employer cost. It records the calculation policy/version and source compensation versions; compensation or policy changes invalidate affected draft results.

The first phase intentionally does **not** calculate PAYE or statutory contributions, approve/finalize a run, pay employees, create payslips/PDFs or contracts. It does not prorate mid-period starters, support non-monthly pay or foreign currency, or add time/absence/per-diem inputs. Payroll records are restricted to authorized business administrators and super administrators. Employee access to compensation and payroll data is denied.

## Security and data integrity

- Added migration `20261210000000_payroll_foundation.sql` for versioned compensation, monthly payroll periods and per-employee results, tenant-scoped foreign keys, constraints, RLS, immutable-history protections and one audited write RPC.
- Browser clients receive read access subject to tenant/admin policy; direct browser and service-role table writes are revoked. Writes go through a transactional `SECURITY DEFINER` RPC that verifies the authenticated actor and active tenant membership/role, locks the tenant row, validates the requested action/revision/source compensation versions, and calls the existing server audit writer. An audit failure rolls back the payroll mutation.
- API identity is derived from the authenticated server session. Client-supplied actor, organization and calculated totals are not authoritative. The server recalculates drafts and enforces a 64 KiB request limit and no-store responses.
- Payroll is limited to 200 employees per run. Duplicate monthly periods, stale revisions, invalid compensation, unsupported lifecycle transitions, invalid calculation output and attempts to change protected payroll history are rejected.
- Tenant/RLS, membership authorization, write restrictions, audit behavior, history protection and draft invalidation were exercised against an isolated PostgreSQL 17 test instance. No hosted or production data was used.

The existing platform approval service is not yet bound to a payroll approval policy. The current feature blocks transitions into review, approval and finalization, so it cannot represent an approved or finalized payroll run.

## Financial and statutory policy

Arithmetic uses the existing Form Engine decimal evaluator and its explicit per-period decimal calculation policy. The UI requires a rounding policy for a run and stores it with the result. Component classifications are explicit. Employer contributions are included in employer cost but cannot silently enter employee deductions or the draft taxable estimate.

`draft_taxable` is only **gross minus components the administrator explicitly classified as excluded from the draft estimate**. It is not a legally verified tax base and no PAYE amount or statutory rate is calculated. The feature does not hardcode tax, pension, minimum-wage or other statutory rates.

The official [Nigeria Tax Act 2025, as gazetted by the National Assembly](https://nass.gov.ng/documents/download/11249) provides the enacted tax framework with a stated commencement of January 1, 2026. The [Taraba State Internal Revenue Service FAQ](https://irs.tr.gov.ng/faq/) summarizes individual income-tax bands and reliefs, but is not used as an executable payroll policy here. The [National Pension Commission’s 2023 FAQ](https://www.pencom.gov.ng/wp-content/uploads/2023/09/PenCom-FAQs-December-2023-1.pdf) describes pension contributions and pensionable emoluments; it predates the present tax commencement and requires current legal/payroll review. Before statutory calculations are introduced, the business must approve the applicable jurisdiction, employee eligibility, taxable/pensionable base, reliefs, contribution rates, effective dates, rounding and treatment of employer-paid employee contributions with qualified payroll/legal review.

## Files

Payroll implementation and evidence added/updated for this phase:

- `apps/web/src/app/(platform)/payroll/page.tsx`
- `apps/web/src/app/api/payroll/route.ts`
- `apps/web/src/app/api/payroll/__tests__/route.test.ts`
- `apps/web/src/components/navigation/sidebar.tsx`
- `apps/web/src/lib/payroll/calculation.ts`
- `apps/web/src/lib/payroll/contracts.ts`
- `apps/web/src/lib/permissions/permissions.ts`
- `apps/web/src/lib/repositories/supabase/supabase-payroll-repository.ts`
- `apps/web/src/lib/services/payroll-service.ts`
- `apps/web/src/lib/services/server-payroll-service.ts`
- `apps/web/src/lib/services/__tests__/payroll-service.test.ts`
- `packages/types/src/auth.ts`
- `packages/types/src/database.ts`
- `packages/types/src/index.ts`
- `packages/types/src/payroll.ts`
- `supabase/migrations/20261210000000_payroll_foundation.sql`
- `supabase/tests/fixtures/payroll_platform.sql`
- `supabase/tests/payroll_foundation.sql`
- `tools/test-payroll-database.ps1`
- `tools/payroll-foundation-browser.cjs`
- `docs/payroll/qa/payroll-draft-desktop.png`
- `docs/payroll/qa/payroll-profiles-mobile.png`
- `docs/payroll/01-PAYROLL-FOUNDATION-IMPLEMENTATION.md`

The repository already had unrelated modified and untracked Form Builder/calculation work before this payroll task. Its 52-file byte-hash baseline was preserved unchanged during payroll implementation. Those pre-existing changes are listed in the final status below and are not payroll deliverables.

## Verification

**Runtime:** Node.js v22.24.0; pnpm 12.23.0; Vitest 2.1.9; PostgreSQL 17.12 for isolated database checks. All tests used a single worker where applicable. No dependency was added.

### Focused and related tests

From `apps/web`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run `
  src/lib/services/__tests__/payroll-service.test.ts `
  src/app/api/payroll/__tests__/route.test.ts `
  src/lib/services/__tests__/submission-service.test.ts `
  src/lib/services/__tests__/form-service.test.ts `
  src/lib/services/__tests__/approval-service.test.ts `
  src/lib/services/__tests__/server-audit-wiring.test.ts `
  src/lib/repositories/supabase/__tests__/supabase-server-audit-writer.test.ts `
  --maxWorkers=1 --minWorkers=1
```

**PASS:** 7 files, 131 tests. Payroll service: 29 tests; API route: 11 tests; existing SubmissionService: 39; FormService: 36; approval service: 4; audit wiring: 3; server audit repository: 9.

Related existing suites, also run with Node 22 and one worker:

- Form Engine: `vitest run src/__tests__/advanced-calculations.test.ts src/__tests__/calculation-evaluator.test.ts src/__tests__/formula-evaluator.test.ts src/__tests__/rules-validation.test.ts src/__tests__/validation.test.ts src/__tests__/hardening.test.ts` from `packages/form-engine` — **122 passed**, 6 files.
- Form Renderer: `vitest run src/__tests__/calculation-ordering.test.tsx src/__tests__/renderer-rules.test.tsx src/__tests__/renderer.test.tsx` from `packages/form-renderer` — **43 passed**, 3 files.
- Form Builder: `vitest run src/__tests__/calculation-ux.test.tsx src/__tests__/dropdown-formula-lookup.test.tsx src/__tests__/ux-redesign.test.tsx src/__tests__/builder.test.tsx` from `packages/form-builder` — **42 passed**, 4 files.
- Isolated database integration/security runner: `./tools/test-payroll-database.ps1` — **46 SQL assertions passed** on disposable PostgreSQL 17.12, with no network, host mounts or published ports; the test container was removed.
- Local browser-facing smoke harness: `node tools/payroll-foundation-browser.cjs` — **17 checks passed** in Chrome under Node 22, including responsive width, draft calculation, reload persistence in the test repository, policy invalidation, forged-total rejection and unauthorized access. This uses a synthetic session and in-memory repository; it is not a hosted end-to-end test.

Vitest prints the existing Vite CJS API deprecation warning; it did not fail tests.

### Typechecks and diff validation

From repository root, sequentially:

```powershell
& $node22 node_modules/typescript/bin/tsc --project packages/types/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-engine/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-renderer/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-builder/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project apps/web/tsconfig.json --noEmit --incremental false
```

**PASS:** all five typechecks exited 0. `git diff --check` passed. Git reports existing LF-to-CRLF working-copy warnings for `apps/web/src/lib/permissions/permissions.ts` and `pnpm-lock.yaml`; their bytes were not rewritten for this task.

### Visual evidence

- Desktop monthly draft and calculation outputs: [payroll-draft-desktop.png](qa/payroll-draft-desktop.png)
- Mobile compensation profiles: [payroll-profiles-mobile.png](qa/payroll-profiles-mobile.png)

These screenshots come from the local smoke harness with synthetic fixtures, not real employee data.

## Remaining work / limitations

- Obtain approved, current Nigerian payroll rules and business policy before calculating PAYE, pension or other statutory deductions.
- Bind payroll approvals to an approved authorization/workflow and audit policy before enabling review, approval or finalization.
- Payslip generation/delivery, employee contracts, payment/export and statutory returns are not implemented.
- Mid-period changes/starters, attendance/leave, overtime, advances, non-monthly schedules and foreign currencies are not supported.
- The browser evidence uses a memory repository and synthetic login; production RLS/API deployment and live authentication were not exercised.
- No production build, hosted database, production data, deployment or full external end-to-end test was run.

## Exact final Git status

Branch `feat/form-builder-ux-redesign`, HEAD `5db1cfac55f25d0e7625cce0d6bafca2872244ad`. Nothing is staged.

```text
 M apps/web/src/components/navigation/sidebar.tsx
 M apps/web/src/lib/permissions/permissions.ts
 M apps/web/src/lib/services/__tests__/submission-service.test.ts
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
?? apps/web/src/lib/payroll/calculation.ts
?? apps/web/src/lib/payroll/contracts.ts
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
?? supabase/tests/fixtures/payroll_platform.sql
?? supabase/tests/payroll_foundation.sql
?? tools/payroll-foundation-browser.cjs
?? tools/stage4b-feasibility/feasibility.test.mjs
?? tools/stage4b-feasibility/preflight.mjs
?? tools/stage4b-feasibility/result-binding.mjs
?? tools/test-payroll-database.ps1
```

The 52 pre-existing modified/untracked file paths captured before the payroll work all retain their SHA-256 hashes. No pre-existing uncommitted work was discarded or overwritten. Payroll remains uncommitted and undeployed; stopped after Phase 1 as requested.
