# Requisition audit fixes — 21 December 2026

## Numbering

`create_numbered_authenticated_submission` allocates the company/year/prefix number and inserts the submission, detail rows and initial approval stage in one PostgreSQL transaction. The unique index on `(organization_id, reference_number)` prevents duplicate document references. The counter uses a transactional row update, so a rolled-back submission does **not** consume a number. Three concurrent TEST submissions on the hosted development database returned distinct references `PR-2026-000002`, `000003`, and `000004`. Two rolled-back allocations both returned `PR-2026-000005`.

## Drafts and requestor defaults

The fill page loads signed-in name/email plus available phone and payroll department/employee reference. An application-side compatibility fallback also fills older immutable requisition versions with missing or obsolete markers. Save Draft persists an incomplete version for its owner; the submission drawer provides a Reopen draft link. The server validates types, file references, tenant, role and draft ownership. Final submission recalculates fields and marks the old draft superseded in the numbered submission transaction. A hosted transaction saved and edited a TEST draft, verified its data, then rolled back.

## PDF and onboarding

The PDF uses the company presentation, a document meta box, three information cards, a paginated items table, totals, notes and attachment entries. A trusted company logo URL is used when available, with a blue monogram fallback. The Formula Library tour points to New and skips unavailable targets; it skips editor guidance until a formula is selected.

## TEST data

Three TEST requisitions were seeded in the isolated `TEST Payroll 2026 Isolated` organization, using Test A as owner. Row-level security checks showed all three to Test A and the TEST payroll officer. Records are marked TEST and await approval; no purchase or payment should result.

## Verification

- Node 22.24.0.
- Focused Vitest rerun: 3 passed, 44 skipped (purchase PDF; draft save/edit/submit; parallel repository calls).
- Initial full `submission-service.test.ts` run: 43 passed, 4 failed. One PDF assertion was corrected; the other three failures are existing code-formula fixture integrity mismatches (`FORMULA_INTEGRITY`) unrelated to these fixes.
- Web typecheck: passed after correcting types for the new profile field and attachment map.
- Hosted migration backup: verified PostgreSQL custom dump and SHA-256 in a private local temporary directory.
- Hosted migrations applied: `20261221010000_atomic_numbered_submissions_and_drafts.sql`, `20261221020000_draft_rpc_role_enforcement.sql`.
- Production browser: TEST user sign-in, Formula Library New tour target, seeded requisition visibility and PDF download passed. The first PDF visual review found a header overlap; the company-name width was reduced and the corrected PDF was visually reviewed in Chrome.
