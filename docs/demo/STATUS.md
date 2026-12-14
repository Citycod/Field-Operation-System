# Demo proof and implementation status

Updated 14 December 2026. The owner approved one hosted migration after a verified backup. No push or deployment was performed in this work.

| Item | Status | Evidence and reason |
| --- | --- | --- |
| Payroll finalization safeguard | Partial | Separate payment authorization and finalization RPC, audit, snapshot/revision/net reconciliation, distinct actors and final record lock pass 32 Phase 3 SQL assertions in disposable PostgreSQL. Hosted migration `20261214000000` is applied and its ledger/objects verified. No real signed-in browser proof or application deployment yet. |
| Payroll form through Form Builder | Not verified | Published schema and submission-to-payroll binding have not yet been implemented. |
| Payslip PDF | Not verified | Finalized-record PDF generation has not yet been implemented. |
| Expense form | Not verified | Receipt and approval flow has not yet been implemented. |
| Employment contract PDF | Not verified | Versioned template and PDF output have not yet been implemented. |
| Custom JS/TS | Blocked | No verified isolated runtime with network, secret, time and memory controls exists. Code execution stays disabled. |
| Investment form | Not verified | Deferred until higher-priority flows. |

## Item 1: finalization safeguard

The existing service rejected every finalization transition, and the database trigger prohibited `approved` to `finalized` pending a separate payment safeguard. The new local migration adds an immutable tenant-scoped payment authorization for an exact approved snapshot and a service-role RPC. It verifies the shared independent approval, approved effective statutory rules, per-employee results and totals, exact net confirmation, revision and snapshot hash. The payroll creator cannot authorize payment; the payment authorizer cannot finalize. The RPC records an audit event atomically with each action. Finalized results and periods remain immutable. This authorizes a payroll record; it does not transfer funds.

The owner approved the hosted migration after a verified backup. `tools/apply-hosted-payroll-finalization.ps1` confirmed the configured project reference and migration ledger, exported a custom-format PostgreSQL archive, read its archive listing, measured 782,559 bytes and SHA-256 `DC983732F9060E1B97D83F094EA59931650D23198F39ADDBF8C1D6EEF90C1322`, then applied migration `20261214000000` and its ledger row in one transaction. The private backup is `C:\Users\user\AppData\Local\Temp\fieldops-private-backups\pre-payroll-finalization-20261214-201745.dump`. A restore drill was not performed. If rollback is required before any finalized records exist, restore the verified backup. After finalized records exist, retain the immutable record and disable the application action while a reviewed corrective migration is prepared; do not delete payroll history. Owner approval is still required before deployment.

### Exact local checks

| Command | Result |
| --- | --- |
| Node 22.24.0: `node apps/web/node_modules/vitest/vitest.mjs run src/lib/services/__tests__/payroll-service.test.ts src/app/api/payroll/__tests__/route.test.ts --maxWorkers=1 --minWorkers=1` from `apps/web` | 2 files, 42 tests passed. |
| Node 22.24.0: `node node_modules/typescript/bin/tsc --noEmit --project apps/web/tsconfig.json` | Exit 0, no errors. |
| `powershell -NoProfile -ExecutionPolicy Bypass -File tools/test-payroll-database.ps1` | PostgreSQL 17.12: Phase 1 46, Phase 2 9, Phase 3 32 SQL assertions passed; isolated container removed. |
| `git diff --check` | Exit 0; Git warned about local LF/CRLF conversion only. |

No browser screenshot, dummy payslip/contract PDF, or three-salary hand check is claimed yet.

### Five-line update

Payroll finalization now has a separate payment authorization and audit path in local code.
The database rejects mismatched totals, missing approval, shared actors and changes to finalized history.
Focused Node 22 tests and 87 disposable PostgreSQL assertions pass.
The hosted migration is applied; deployment and a real browser flow remain unverified.
Payroll forms and document output are next; no live payments were initiated.
