# Formula Library database migration log

| Migration | Applied to | Result | Notes |
| --- | --- | --- | --- |
| `20261215000000_quickjs_formula_version_guard.sql` | Development Supabase project | Applied 2026-12-15 | Additive guard update. Accepts `expression-v2` and `quickjs-v1`; validates QuickJS source/compiled source/compiler version/hash and typed input/output declarations while preserving the existing formula version immutability and transition checks. Database assertions accepted a published QuickJS version, rejected a malformed version, and rejected edits to a published version. |

Rollback: `supabase/rollbacks/20261215000000_quickjs_formula_version_guard.sql`. It refuses to revert while any QuickJS formula versions exist, so published snapshots are never orphaned by restoring the old engine allowlist.
