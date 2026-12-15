# Live verification follow-up — 2026-12-15

Deployment `dpl_CessJoUVLuSBxnoN5Pfx73wEvwgU` is READY at `https://field-operation-system.vercel.app`; Vercel metadata reports Git SHA `8bb2670c506090504ee9b10cba8d123a0e9e2053`.

- Browser login as TEST payroll officer: passed.
- Builder UI: a TEST draft was created; a form section, two currency fields and a calculated field were added through Chrome. JavaScript and TypeScript mode controls were visible. Formula mapping, Builder Test, publication, submission and stored calculated results were not completed.
- Expense UI: a published TEST expense form was created. Full receipt verification failed. `packages/form-renderer` retains a local File handle and `apps/web/src/app/api` has no receipt upload route. A metadata-only JSON submission was accepted (submission `ee7a5841-e21b-405c-bb5e-19de2ea42dff`), so neither stored bytes nor bucket owner/approver read rules can be confirmed. This record is not proof of a receipt upload.
- Payroll: existing TEST period `f4e31ef4-cbe7-4f75-9252-b97752bf1460` was finalized before this deployment. Browser API checks returned three PDFs (Test A/B/C), and Test A was denied Test B's PDF with HTTP 403. A fresh submit/approve/finalize run was not performed on this deployment.
- Contract: TEST submission `e8353913-0a85-4e36-867c-5e86f1b11b24` entered approval, and its draft PDF returned HTTP 200 after migration `20261215010000_form_approval_subject_identity.sql`.
- QuickJS: JS/TS live test endpoints returned `90000.00` and `510000.00`; an infinite loop returned HTTP 422.

Screenshots under `docs/demo/live` document the screens shown. Do not classify the incomplete UI flows or receipt storage as passed.
