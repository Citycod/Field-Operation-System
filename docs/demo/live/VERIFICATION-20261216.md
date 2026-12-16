# Live browser verification — 2026-12-16

URL: https://field-operation-system.vercel.app
Final code deployment: `dpl_ASjLtoeVWDk2P1FKZUL5NhJs5y23` (`5f85615`).

| Browser step | Result | Evidence |
| --- | --- | --- |
| Builder currency fields, published JS gross and TS tax formulas, mapped inputs and Test | Pass: JS `120000.00`; TS `0.00` | [JS Test](builder-js-test-live-20261215.png), [TS Test](builder-ts-test-live-20261215.png) |
| Publish and submit form through UI | Pass: form `cd1f25c9-6ead-4338-9fe9-c4cc6b2a6893`; final deployment submission `8a27a2ba-3478-436b-bceb-2e255154462b` | [Submitted](builder-code-submitted-final-live-20261216.png) |
| Inspect stored results through Submissions UI | Pass: gross `120000.00`, tax `0.00`; no calculation error displayed | [Stored results](builder-stored-results-fixed-live-20261216.png) |
| Fresh TEST payroll draft and statutory assessment | Pass: January 2027 period `5f530c46-9740-4281-a15d-4876c47db7c5`; Test A PAYE `2420.00`, net `80380.00` | [Assessment](payroll-jan2027-assessed-live-20261215.png) |
| Submit, independently approve, authorize exact payment snapshot, finalize | Pass: finalizer TEST account held required `super_admin` role; payment authorization was by a different TEST administrator; period finalized at revision 5 | [Approval task](payroll-jan2027-approval-task-live-20261216.png), [Finalized](payroll-jan2027-finalized-live-20261216.png) |
| Open Test A payslip from payroll UI and as Test A | Pass: valid PDF, `TEST - NOT FOR PAYMENT`, net `80380.00`; reopened on final deployment | [Payslip](payslip-test-a-2027-01.pdf) |

Encountered and resolved: the fill renderer previously blocked code formulas with `Code formula requires the isolated server runtime.`; the read-only renderer hid saved results. The live browser and focused renderer tests now pass. February 2026 remains an unfinalized TEST draft: its configured annualized withholding policy rejects non-January assessment with `Annualized current-period withholding is supported only for January with independently verified zero opening YTD.` January 2027 used separately verified TEST zero opening YTD instead. An obsolete Test A input version returned `PAYROLL_CONFLICT`; the current version was verified. No compliance check was bypassed.

Node 22 verification: renderer focused tests 29 passed; monthly statutory tests 7 passed; renderer and web typechecks passed; production build passed. The earlier broader SubmissionService suite had three unrelated formula-integrity failures, so it is not reported as passing.
