# Reusable Formula Library — Release A implementation note

**Status:** Expression library and QuickJS formula snapshots are implemented. Migration `20261215000000_quickjs_formula_version_guard.sql` adds database acceptance and required-shape validation for `quickjs-v1`, retaining all existing publication and immutability checks. See `FORMULA-MIGRATION-LOG.md` for the hosted application result.

## What is implemented

- A tenant-owned expression formula library with name, description, typed inputs, optional defaults, typed output, nested published formula references, explicit decimal policy, and a declared per-grid-row or form-result rounding scope.
- Separate `formulas.author`, `formulas.publish`, `formulas.manage_access`, and `formulas.use` permissions. Active tenant membership is checked by the server service. Administrators have all four permissions; managers may use granted formulas. Formula records are written only by the trusted server role. Tenant read policies and role grants control direct database reads.
- Draft, published, archived, and permanently revoked version states. Published expression snapshots are immutable by trigger. A new draft gets a new version number; a published form never switches versions automatically.
- Form publishing resolves and pins the exact root version, transitive nested versions, engine version and content hash. The database publish trigger compares every pinned snapshot with the same-tenant library record and rejects unavailable, unauthorized, altered, archived or revoked versions. Direct authoring through authenticated database credentials is denied.
- Builder mode for reusable formulas: list authorized published versions, map typed parameters to form or grid fields or constants, test sample values with the shared expression evaluator, and keep the pin in the draft for Preview. The Formula Library page at `/formulas` supports authoring, versioning, nested formula mapping, testing, access management, archival and emergency revocation. Users choose a decimal policy; no tax or payroll rule is supplied by default.
- The Renderer uses the existing shared calculation engine. SubmissionService ignores submitted calculated values, verifies every pinned version against the database, computes authoritatively, blocks failures, and persists formula version, engine version, content hash, validated inputs and result in `formulaProvenance`. Returned submissions recalculate with their original form version and retain up to ten previous provenance snapshots. Approval plans continue to consume the stored computed fields.
- Existing forms without reusable formulas continue through the existing schema, renderer and submission paths. No Visitor Registration Form record, blue branding, payroll code, custom-code execution, hosted data, QA screenshot, commit or deployment was changed by this work.

## Architecture and trust boundary

The pure `@field/form-engine` evaluator validates a transitive pin closure and evaluates expressions with `decimal.js`. It has no Supabase dependency. The Builder and Renderer call that same engine. The library service is responsible for organization membership, role grants, version selection and hashing; Supabase stores the immutable snapshots. Form publication checks permission and rebuilds pins server-side from stored versions. A database trigger checks those pins again in the publication transaction. SubmissionService checks for subsequent revocation before using the form's pinned snapshot.

Formula writes use the service-role repository only after the authenticated server service authorizes the user. Anonymous and authenticated client credentials have no table write grant. The create RPC atomically inserts the definition and first draft. Database triggers record formula creation, metadata and draft edits, publication, archival, revocation, and access grants in the same transaction as each write. A service-role RPC deletes an access grant and records its audit event atomically. Audit failures roll back the corresponding formula change. The server checks the formula version hash and exact snapshot before use.

## Files changed for this release

- Engine: `packages/form-engine/src/schema/reusable-formulas.ts`, `schema/calculation-contracts.ts`, `schema/form-schema.ts`, `schema/index.ts`, `rules/reusable-formulas.ts`, `rules/schema-calculations.ts`, `rules/index.ts`, `validation/publish-validator.ts`, and `src/__tests__/reusable-formulas.test.ts`.
- Builder: `packages/form-builder/src/reusable-formula-editor.tsx`, `calculation-builder.tsx`, `calculation-authoring.ts`, `form-builder.tsx`, `types.ts`, `validation-diagnostics.ts`, and `src/__tests__/reusable-formula-editor.test.tsx`.
- Web service/API/UI: `apps/web/src/lib/repositories/formula-repository.ts`, `repositories/supabase/supabase-formula-repository.ts`, `services/formula-library-service.ts`, `services/server-formula-service.ts`, `services/form-service.ts`, `services/submission-service.ts`, `services/server-form-service.ts`, `permissions/permissions.ts`, `forms/formula-api-response.ts`, `app/api/formulas/**`, `app/api/formula-versions/**`, `app/(platform)/formulas/page.tsx`, `app/(platform)/forms/[formId]/builder/page.tsx`, and focused service tests for formula library, forms and submissions.
- Shared types/database: `packages/types/src/reusable-formula.ts`, `auth.ts`, `database.ts`, `index.ts`.
- Database and verification: `supabase/migrations/20261213000000_reusable_formula_library.sql`, `supabase/rollbacks/20261213000000_reusable_formula_library.sql`, `supabase/tests/formula_library_setup.sql`, `supabase/tests/formula_library.sql`, `tools/test-formula-migration.ps1`.

Other pre-existing modified and untracked files remain in the working tree. The generated `packages/form-engine/tsconfig.tsbuildinfo` was restored to its original bytes after local compilation.

## Verification executed

Runtime: Node.js **22.24.0** using the previously verified temporary Node binary. Vitest 2.1.9 used one worker. No screenshot generation was run.

| Check | Result |
| --- | --- |
| `packages/form-engine`: `node_modules/vitest/vitest.mjs run --maxWorkers=1 --minWorkers=1` | 234 passed, 0 failed, 15 files |
| `packages/form-renderer`: same command | 43 passed, 0 failed, 3 files |
| `packages/form-builder`: same command | 93 passed, 0 failed, 11 files |
| `apps/web`: focused `form-service.test.ts`, `submission-service.test.ts`, `formula-library-service.test.ts` with `-t 'replaces draft-supplied\|stores authoritative reusable\|tenant formula library'` | 6 passed, 75 skipped by the filter, 0 failed |
| Earlier focused web `submission-service.test.ts` and `formula-library-service.test.ts` | 43 passed before the later permission changes; final focused cases above were rerun |
| `tools/test-formula-migration.ps1` | Passed in disposable PostgreSQL 17; asserted atomic create, immutable published content, denied direct writes, tenant/role reads, exact form pins, archived selection rejection and revocation actor. Container removed. |
| `tsc --project <project>/tsconfig.json --noEmit --incremental false` | Passed for `packages/types`, `packages/form-engine`, `packages/form-renderer`, `packages/form-builder`, and `apps/web`. |
| `git diff --check` | Passed; existing line-ending notices only. |

The broader web Vitest run was started but intentionally stopped after the owner requested no unnecessary tests. Its partial output is **not** counted as a full-suite pass.

## Deployment and rollback

The owner approved a local backup and hosted migration. `20261213000000_reusable_formula_library.sql` and its ledger entry were applied in one transaction on 2026-12-14. The migration is additive. For an unused installation, `supabase/rollbacks/20261213000000_reusable_formula_library.sql` removes it and refuses to run if formulas or pinned forms exist. Once data exists, the safe application rollback is to retain the additive tables and pinned records; a data-removing schema rollback requires a separate reviewed data migration.

## Remaining limits and decisions

- Hosted signed-in end-to-end use remains unverified. The local database assertion harness uses a minimal synthetic fixture, not the complete hosted schema.
- Formula audit atomicity was corrected locally on 2026-12-13. The disposable PostgreSQL fixture verifies that failed audit writes roll back metadata edits and access removal, and that create, publish and grant emit audit events. The hosted migration is installed, but an authenticated live audit workflow has not been executed.
- The Formula Library page has focused component coverage for choosing, mapping and testing a published version; a live browser run against the migrated database has not been executed.
- Decimal scale, precision, rounding mode, rounding stage and whether to round each grid row or the form result require business approval for each financial policy. Tax or payroll policies have not been invented. Empty, zero, negative, large and division-by-zero behavior follows the existing expression evaluator; invalid values block publication or submission rather than producing a silent result.
- Editing submission inputs in an approval decision is not a feature of the existing approval workflow. Returned submission resubmission recomputes from the originally pinned version and retains provenance history.
- Release B custom JavaScript/TypeScript remains disabled. The isolation feasibility gate has not passed; no sandbox or arbitrary-code runtime is claimed.

## Continuation verification (2026-12-13)

The uncommitted audit correction changed `supabase/migrations/20261213000000_reusable_formula_library.sql`, its rollback and SQL fixture files, the formula repository interface and Supabase implementation, `FormulaLibraryService`, both server service factories, reusable formula row/database types, and the focused formula-library service test fixture. The migration remains unapplied to hosted infrastructure. The older `HANDOFF.md` reflects the 2026-11-26 baseline and is not a current implementation report.

Focused checks after the correction: Node.js 22.24.0 `tsc --project apps/web/tsconfig.json --noEmit --incremental false` passed; `vitest run src/lib/services/__tests__/formula-library-service.test.ts --maxWorkers=1 --minWorkers=1` passed 4/4; `tools/test-formula-migration.ps1` passed against disposable PostgreSQL 17, including the new audit rollback assertions. The previous engine, renderer, builder and five-project typecheck counts above predate this audit correction and have not been rerun in this continuation. No browser harness or screenshots were run.

This paragraph described the pre-deployment gate as of 2026-12-13. The backup and migration steps were completed on 2026-12-14. A signed-in live smoke test of permissions, formula creation, pinning, submission provenance and revocation remains outstanding. The rollback file removes the unused formula schema only; if any formula or pinned form data exists, retain the schema and roll back application code pending a separate data migration.

## Hosted migration verification (2026-12-14)

The configured hosted project had 18 migration ledger entries, ending at `20261212000000`, with no Formula Library tables or existing form formula pins. The Supabase backup API reported no completed managed backup and no point-in-time recovery. After explicit approval for a sensitive local data export, a PostgreSQL custom-format backup was written to `C:\Users\user\AppData\Local\Temp\fieldops-private-backups\pre-formula-20261214-194055.dump`. Its archive listing was readable; it is 645,112 bytes and has SHA-256 `2B27E6AB5097472C532776B4F415685B4F77B845B75F582785A2EA35DAF11BE8`. No restore drill was performed, so recovery is not independently proven.

The migration and ledger insert committed in one transaction with a 10-second lock timeout and 120-second statement timeout. Read-only checks found the ledger entry, all three formula tables, both write RPCs, five expected triggers, RLS enabled on all three tables, two read policies, zero authenticated direct-write grants and zero formula definitions. Supabase REST recognized `formula_definitions` and denied an anonymous read with a table-privilege error, as intended. No production formula or form data was created or modified by verification. A signed-in application workflow remains unverified.
