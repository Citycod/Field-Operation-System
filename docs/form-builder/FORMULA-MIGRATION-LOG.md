# Formula Library database migration log

| Migration | Applied to | Result | Notes |
| --- | --- | --- | --- |
| `20261215000000_quickjs_formula_version_guard.sql` | Development Supabase project | Applied 2026-12-15 | Additive guard update. Accepts `expression-v2` and `quickjs-v1`; validates QuickJS source/compiled source/compiler version/hash and typed input/output declarations while preserving the existing formula version immutability and transition checks. Database assertions accepted a published QuickJS version, rejected a malformed version, and rejected edits to a published version. |
| `20261215010000_form_approval_subject_identity.sql` | Development Supabase project | Applied 2026-12-15 | Fills `subject_id` from `submission_id` for legacy form submission approval writers. A live TEST contract submission succeeded with `approvalStarted: true` after the migration. Payroll subject validation remains intact. |

Rollback: `supabase/rollbacks/20261215000000_quickjs_formula_version_guard.sql`. It refuses to revert while any QuickJS formula versions exist, so published snapshots are never orphaned by restoring the old engine allowlist.

Approval compatibility rollback: `supabase/rollbacks/20261215010000_form_approval_subject_identity.sql`. Apply only after every form approval writer supplies `subject_id` explicitly.
