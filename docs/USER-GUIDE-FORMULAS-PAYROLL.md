# User guide: Formula Library, custom code, payroll and receipts

**Platform:** Field Workforce & Operations Management Platform

**Updated:** 16 December 2026
**Application:** https://field-operation-system.vercel.app/

This guide follows the screens currently available in the blue FieldOps application. Start by signing in and choosing the correct company in the organization selector at the top of the sidebar. Forms, formulas, employees, payroll records and uploaded files belong to that company. Check the active company before entering data.

> **For real payroll:** use only business-approved statutory rules, evidence, rates, dates and rounding policies. Examples marked **TEST** are for learning and must not be treated as approved tax advice or payment instructions.

## Contents

1. [Choose the right calculation tool](#1-choose-the-right-calculation-tool)
2. [Create a Formula Library formula](#2-create-a-formula-library-formula)
3. [Write and test JavaScript or TypeScript](#3-write-and-test-javascript-or-typescript)
4. [Use a formula in the Form Builder](#4-use-a-formula-in-the-form-builder)
5. [Run monthly payroll](#5-run-monthly-payroll)
6. [Understand year-to-date PAYE](#6-understand-year-to-date-paye)
7. [Submit an expense with a receipt](#7-submit-an-expense-with-a-receipt)
8. [Prepare an employment contract PDF](#8-prepare-an-employment-contract-pdf)
9. [Troubleshooting and access](#9-troubleshooting-and-access)

## 1. Choose the right calculation tool

| What you need | Where to go | What it does |
| --- | --- | --- |
| Add, subtract, multiply, divide, SUM, MIN, MAX or COUNT | **Form Builder → calculated field → Advanced / Developer Settings → Basic** | Configure a calculation without writing code. |
| Field references, variables, comparisons or nested `IF` | **Form Builder → calculated field → Advanced** | Configure an expression using the shared calculation engine. |
| A formula shared across forms | **Formula Library** | Save and publish a versioned formula, then select its published version in a form. |
| Complex JavaScript or TypeScript | **Formula Library → JavaScript / TypeScript → Write code**, or **Form Builder → calculated field → JavaScript / TypeScript → Write code** | Author code in the wide editor; test it before publishing. |
| Official monthly PAYE and pension for a payroll period | **Payroll → Statutory rules** and **Payroll periods** | The payroll service calculates from approved, effective-dated rules and verified employee inputs. |

The five modes under a calculated field are shown as a **vertical list**, so JavaScript and TypeScript remain visible in a narrow Builder panel. **Formula Library** is also a direct link in the left sidebar.

### Important difference between form previews and statutory payroll

A Form Builder formula can show a gross, tax or net **preview** and its saved submission is recalculated on the server. That does **not** make the formula an approved statutory PAYE rule. The authoritative monthly payroll run uses the separate **Statutory rules** workflow, effective dates, verified inputs and approval controls. A custom JavaScript tax preview does not replace those controls or automatically change final PAYE.

## 2. Create a Formula Library formula

1. Open **Formula Library** from the sidebar. The left column lists formulas in the selected company.
2. Select **New**. Enter a clear **Name** and optional **Description**. For example: `TEST Gross salary`.
3. Choose **Expression** or **JavaScript / TypeScript**. For code, choose **Language: JavaScript** or **TypeScript**.
4. In **Input parameters**, select **Add input** once for each value the formula needs. Give every input a stable key such as `basic` or `allowances`; choose its type (**Decimal**, **Boolean** or **Text**) and mark it **Required** when omission must be an error. Decimal money values are supplied as strings such as `"125000.00"`.
5. In **Output and decimal policy**, choose the output type. For a money result, select **Decimal**, the rounding scope (**Each grid row** or **Form result or total**), and your organization's approved policy ID, scale, significant digits, rounding method and rounding stage. The app does not choose a tax or payroll rounding policy for you.
6. If writing code, select **Write code** to open the full-screen editor. The editor has code on the left and input selection, sample values, test output and actions on the right.
7. Select **Save draft**. A newly created code formula must be saved before it can receive a publication test.
8. Enter sample values and select **Test**. Check the result and execution time. Correct errors and retest. Testing creates no form submission or payroll record.
9. After a successful test of the **current source**, select **Publish**. The button is disabled when the current code has no passing test. The server also rejects a publish request without a matching passing test.

Editing the source after a passing test clears that pass. Save and test the changed source again. Published versions are immutable; use **Create new draft** to revise a published formula, then test and publish the new version. Forms already pinned to an older version keep using that older version until you update and republish the form.

Administrators can manage formula access under **Use access**. Grant manager or employee use only when those roles should use the formula. Authoring and publishing also depend on the user's company role.

### Expression example

Create Decimal inputs named `amount` and `rate`. An expression such as `amount * rate / 100` calculates a percentage using an explicitly supplied rate. Nested `IF` expressions and references to other published expression formulas are available in Expression mode. Test with sample inputs before using the version in a form.

## 3. Write and test JavaScript or TypeScript

### Start with Easy mode

New code formulas open in **Easy mode**. Write the calculation body using plain input names. You do not need to write `function calculate(input)` or call `Decimal` yourself:

```js
const gross = basic + housing + transport;
let tax = 0;
if (gross > threshold) {
  tax = percent(gross - threshold, rate);
}
return tax;
```

The editor suggests `basic`, `housing`, `transport`, `threshold` and `rate` as inputs. Select **Add suggested inputs**, review each suggested type, and enter sample values. Required inputs must be supplied; a blank required amount is an error. **Test** shows the result without creating a submission. **Save draft** compiles the source to decimal-safe JavaScript and stores its version and hash; **Publish** requires a passing test for that exact saved source. Switch to **Advanced** for the earlier `calculate(input)` style. Existing published Advanced formulas keep their behavior.

Easy mode converts `+`, `-`, `*`, `/`, `%`, comparisons and number literals to exact decimal operations before saving. Adding text to text remains text concatenation. Unsupported constructs show a line and a suggested correction; the code still runs only in the isolated QuickJS worker. Money values enter and leave as decimal strings.

| Helper | Example | Purpose |
| --- | --- | --- |
| `percent` | `percent(basic, rate)` | Percentage of an amount using a supplied rate. |
| `min` / `max` | `min(scheduled, balance)` | Choose the lower or higher decimal. |
| `round` | `round(amount, 2)` | Round to the requested decimal places. |
| `sum` | `sum([basic, housing])` | Add a list of decimals. |
| `between` | `between(score, 70, 100)` | Inclusive range check. |
| `bands` | `bands(income, table)` | Apply progressive percentage bands. |
| `ifBlank` | `ifBlank(optional_amount, 0)` | Use a deliberate fallback for an optional blank value. |

The **Templates** menu groups examples for gross/net pay, PAYE bands, bonuses, overtime, loan deductions, VAT, discounts and investment returns. Each supplies sample inputs and an expected answer. The PAYE template includes a small **TEST tax bands** table; enter approved thresholds and rates before real use. Its example rates are teaching figures, not Nigerian statutory settings. The **If / Else if / Else rule builder** creates code from condition rows and can reopen only rules it generated. Review the generated code before testing.

Output rounding defaults to scale **2**, **18** significant digits, **half up**, at the **final result**. Open **Advanced rounding** to change the policy. These are authoring defaults, not business approval for tax or payroll; confirm the policy before real financial use.

### Advanced mode

The **Write code** panel includes line numbers, syntax colours, bracket matching, automatic indentation, inline syntax/type error markers and autocomplete. The **Starter template** menu offers gross salary, a commented tax `if/else` example, percentage bonus and conditional allowance. Selecting a template replaces the current editor text, so save work you want to keep first.

The right panel lists inputs. Click an input to insert `input.fields.key` or `input.variables.key` at the cursor. Autocomplete also offers those paths and common `Decimal` methods. Use **Ctrl+Enter** to run the test and **Ctrl+S** to save the draft. On Mac, the Command key also works.

### JavaScript: gross pay

Add required Decimal parameters `basic` and `allowances`, then use this source:

```js
// Inputs are decimal strings. Return a decimal string.
function calculate(input) {
  return new Decimal(input.fields.basic)
    .plus(input.fields.allowances)
    .toString();
}
```

For TEST sample values `basic = 100000.00` and `allowances = 25000.00`, the result before the selected output rounding policy is `125000`. The published version's decimal policy determines the stored output scale. Do not use JavaScript floating-point arithmetic for money.

### TypeScript: conditional percentage

Add required Decimal parameters `amount`, `threshold` and `rate_percent`:

```ts
type Inputs = {
  fields: { amount: string };
  variables: { threshold: string; rate_percent: string };
};

function calculate(input: Inputs): string {
  const amount = new Decimal(input.fields.amount);
  const threshold = new Decimal(input.variables.threshold);

  if (amount.lessThanOrEqualTo(threshold)) {
    return '0';
  } else {
    return amount.minus(threshold)
      .times(input.variables.rate_percent)
      .div(100)
      .toString();
  }
}
```

The threshold and percentage come from declared inputs, not from a hard-coded tax rate. This example is a **form calculation example**, not a complete statutory tax schedule. For several bands, extend the `if/else` branches and test values on both sides of every threshold. The approved payroll tax bands still belong in **Payroll → Statutory rules**.

### Code rules and errors

- Define `calculate(input)` and return the declared output type. Decimal output must be a plain decimal **string**; Boolean output must be a Boolean.
- Declare every input used by the code. A required input that is blank or missing produces an error; it is not silently changed to zero.
- Code executes **on the server** in a fresh QuickJS worker. Imports, network access, database access, environment variables and host APIs are unavailable. Execution has time and memory limits. An infinite loop stops with an error.
- The editor shows syntax and TypeScript type diagnostics inline. The test result panel shows calculation errors and run time. A failed test does not unlock **Publish**.
- Form submissions recalculate code results on the server. Do not rely on a number shown only in the browser for a financial record.

See the actual [code-writing screen](demo/live/code-editor-tax-writing-20261216.png), [test result](demo/live/code-editor-tax-tested-20261216.png) and [published status](demo/live/code-editor-tax-published-status-20261216.png).

## 4. Use a formula in the Form Builder

1. Open **Form Builder** from the sidebar. Open a draft form or create one.
2. Under **Design**, add the input fields first. Use **currency** or **number** fields for Decimal inputs. Then add a **calculated** field where the result should appear.
3. Open that calculated field's **Advanced / Developer Settings**. Select **Reusable formula**, **JavaScript** or **TypeScript** from the vertical mode list. The code modes filter the picker to published code formulas of that language.
4. Select a **Published formula version**. If the picker is empty, create, save, successfully test and publish a formula in **Formula Library**, then return to the Builder.
5. Under **Map inputs**, connect each formula input to a form field, a Details/Grid row field where applicable, or an explicit constant. Use the displayed field labels and keys to confirm the right source. Do not map a money input to an unrelated text field.
6. Enter sample values under **Test with sample values** and select **Run test**. Check the calculated output and any error. Code tests do not submit a form.
7. Save the form draft, preview it, then publish the form after its configuration validates. A published form pins the exact formula version. Fill the published form to create a real submission; the server recalculates the result before storing it.

To create a new code formula without leaving the Builder, choose **JavaScript** or **TypeScript**, then **Write code**. Enter a formula name, select input fields, enter any comma-separated variable names, choose an approved decimal policy, save the draft, test it and publish. After publication, map its inputs in the calculated field. Details/Grid row calculations run independently for each row.

## 5. Run monthly payroll

Payroll has two related parts: a **one-employee form submission** can create or update an employee's compensation profile, while a **monthly payroll period** calculates all eligible employees. A preview in the form is never the final statutory result.

### A. Prepare people, compensation and rules

1. In **Users & Roles**, ensure each employee is an active member of the correct company. Payroll does not automatically enroll every member.
2. Open **Payroll → Payroll profiles**. Choose **Existing member**, enter employee reference, salary structure, employment status, effective date, basic salary, allowances, deductions and employer contributions. Mark **Eligible for payroll** where appropriate. Select **Save compensation version**. A later salary change creates a new effective-dated version; finalized history stays locked.
3. Alternatively, under **Payroll → Payroll periods**, use **Payroll input form** to create a published **TEST Payroll employee input** form. Fill it once per employee. That submission is validated on the server and linked to a compensation profile. Its gross preview is not a statutory PAYE approval or a monthly payroll run.
4. Open **Payroll → Statutory rules**. A payroll administrator enters a versioned PAYE or pension rule as **Rule configuration JSON**, including jurisdiction, effective dates, eligibility, component classifications, explicit calculation config, decimal policy and source references. Select **Save rule draft**, then **Submit for approval**. A different authorized administrator reviews the task in **Approvals Workflow**. Draft or unapproved rules do not affect payroll. Rates and bands must come from the company's verified rules; the app does not preload Nigerian rates.

For PAYE, the rule config includes `bands`, `minimum_wage_exemption_annual`, `rent_relief_rate_percent`, `rent_relief_maximum_annual` and `withholding_method`. For pension, it includes employee and employer rates, pensionable component keys and eligible employment categories. Each pay component must be classified as taxable or excluded by the PAYE rule. If a rule does not cover the whole month, assessment stops.

### B. Calculate one month

1. Open **Payroll → Payroll periods**. Select the **Month** and an approved decimal policy; enter its ID, scale, significant digits, rounding method and stage. Select **Create monthly period**.
2. In the period table, select **Calculate draft**, then **View breakdown**. Draft gross and net are estimates.
3. In **Add employee statutory input**, select each employee and enter current employment category, tax and pension jurisdictions, actual relief claims, evidence flags and an evidence reference. Use decimal strings, including explicit `"0"` values. Select **Save input version**. A **different** payroll administrator selects **Verify input** for each employee.
4. For the first in-platform month of the tax year, include a verified `opening_ytd` object. For later months with an approved in-platform prior period, **omit** `opening_ytd`; the server reads the prior employee snapshot. Do not type over approved history.
5. After **all** employees have verified inputs, select **Assess statutory payroll**. Review the **Employee statutory breakdown** and period totals. The server computes PAYE, employee and employer pension, deductions, net pay and YTD values.
6. Select **Submit for review**. A different administrator approves the payroll task in **Approvals Workflow**.
7. Open the approved period again. Under **Payment safeguard and finalization**, type the **exact approved net pay** and tick the review confirmation. A permitted administrator who did not create the period selects **Authorize payment safeguard**. Another administrator, different from the payment authorizer, selects **Finalize and lock payroll**.
8. Only after finalization, use **Download payslip** in the employee breakdown. Finalization locks the payroll record; it **does not send money**.

After saving an input, verifying an input, assessing, submitting for review or authorizing payment, the page refreshes and closes the detail panel. Select **View breakdown** on the period again before continuing to its next action.

### First-month YTD input example — TEST data only

The following example shows the required shape. Replace jurisdictions, category, amounts and evidence with verified values for the employee and approved rules. The pension relief shown is a TEST amount, not an assumed rate.

```json
{
  "employment_category": "private_test",
  "tax_jurisdiction": "NG-TEST-2026",
  "pension_jurisdiction": "NG-TEST-2026",
  "current_reliefs": {
    "pension_employee_actual": "7200.00",
    "nhf_actual": "0",
    "nhis_actual": "0",
    "owner_occupied_mortgage_interest_actual": "0",
    "life_insurance_actual": "0",
    "other_claims_evidence_verified": true,
    "annual_rent_paid": "0",
    "rent_claim_evidence_verified": false
  },
  "relief_evidence_reference": "TEST verified pension contribution record",
  "opening_ytd": {
    "gross_emoluments": "0",
    "paye_withheld": "0",
    "pension_employee_contribution": "0",
    "months_assessed": 0,
    "reliefs": {
      "pension_employee_actual": "0",
      "nhf_actual": "0",
      "nhis_actual": "0",
      "owner_occupied_mortgage_interest_actual": "0",
      "life_insurance_actual": "0",
      "other_claims_evidence_verified": false,
      "annual_rent_paid": "0",
      "rent_claim_evidence_verified": false
    },
    "source_period_id": null,
    "opening_evidence_reference": "TEST independently verified zero opening YTD"
  }
}
```

For a new hire starting in July with verified zero YTD, `months_assessed` is still `0` in the opening input. The July assessment becomes that employee's first assessed month. For a verified nonzero opening balance from earlier employment in the same tax year, provide the real cumulative figures and the number of months represented by that evidence. Missing pension, PAYE, relief or month-count values are errors.

## 6. Understand year-to-date PAYE

For a rule configured with `annualized_current_period`, the server uses **verified cumulative** taxable earnings and reliefs, projects them to an annual figure using the employee's assessed-month count, applies the approved annual PAYE rule, then computes:

```text
tax due to date = approved annual PAYE × assessed months ÷ 12
current PAYE = max(0, tax due to date − PAYE already withheld)
```

Each statutory result stores cumulative taxable earnings, employee pension, PAYE withheld and the calculation inputs. The next month reads the prior approved statutory result for that employee. PAYE cannot silently become a negative deduction under this annualized method. Decimal rounding follows the rule's approved policy, so a one-cent variation between months can be normal when cumulative amounts reconcile.

The detailed [January–March TEST hand calculations for employees A, B and C, plus a July raise](payroll/04-YTD-ANNUALIZATION.md) show the expected values and rounding. The annualization policy follows the product owner's instruction; business approvers must review treatment of nonrecurring reliefs and midyear hires before applying a rule to real pay.

## 7. Submit an expense with a receipt

1. Open **Form Builder**. An administrator can select **Create expense form** in the Form Library; it creates a published expense request form in the selected company.
2. Select **Fill form** on **Expense request**. Enter expense date, category, amount, business purpose and a receipt.
3. Choose a **PDF, PNG or JPEG** receipt up to **5 MB** and select **Validate form**. The file is uploaded first; the form submission then stores its file reference. A filename or file description without stored bytes is rejected.
4. After submission, select **Open receipt**. The server grants a short-lived signed URL only to the submitter, an approver on that submission or an administrator in the same company. Another employee or tenant cannot open it. The form uses the existing manager approval workflow.

The [live TEST receipt submission](demo/live/receipt-upload-20261216.png) stored real PNG bytes; the owner's read succeeded and another employee's read returned HTTP 403.

## 8. Prepare an employment contract PDF

1. In **Form Builder**, an administrator selects **Create contract form** in the Form Library. This creates a published **Employment contract details** form with a versioned document template and an approval step.
2. Fill one contract form for one employee. Enter the employee's membership ID, full name, job title, work location, start date, monthly gross salary and additional terms. Check the employee and company before submitting.
3. In **Submissions**, open the contract submission. Select **Download draft contract PDF** to review the populated placeholders. The draft is marked **DRAFT - NOT FOR PAYMENT**.
4. A business administrator reviews and approves the submission in **Approvals Workflow**. Reopen the submission and select **Download approved contract PDF**. The PDF identifies the template version used. Internal approval does not record signatures or complete legal execution.

Employees can open only their own submitted contract PDFs; administrators with the required form permission can open contracts in their company. If terms or template text need changing, publish a new form version so existing submissions remain tied to their original version. The repository includes a [sample contract PDF](demo/sample-contract.pdf) with dummy data.

## 9. Troubleshooting and access

| What you see | What to check |
| --- | --- |
| **No published formulas are available** | Open **Formula Library**, create or choose a formula, save a draft, run a passing test for code and publish. Confirm you are in the same company and have use permission. |
| **Publish** is disabled | Save the current code draft, provide every required sample input, run **Test**, correct errors and test again. Any source edit clears the prior pass. |
| A syntax/type marker appears | Open the line shown in **Code errors**. Check brackets, TypeScript types and declared input keys. |
| `Missing required code input` | Map the input in the Builder or provide a sample value. Do not leave required money values blank or substitute zero without evidence. |
| A form preview differs from expected payroll tax | Form previews use their configured formula. Payroll finalization uses separately approved statutory rules and verified YTD inputs. Check the approved rule version, effective date and evidence. |
| `PAYROLL_STATUTORY_BLOCKED` | Check separately verified employee input versions, opening YTD evidence, active approved rules, tax/pension jurisdictions and classification of every earning component. |
| **Assess statutory payroll** is disabled | Calculate the draft first, open **View breakdown**, and ensure the period is still calculated and not already assessed. |
| Payroll approval or finalization is unavailable | Confirm approved statutory results, independent workflow approval, exact net confirmation, payment authorization by a different administrator and an unchanged period revision. Do not bypass these controls. |
| A receipt upload fails | Use PDF/PNG/JPEG under 5 MB, choose an actual file, and submit while signed into the company that owns the form. |
| A receipt link returns 403 | The signed-in account must be the submitter, a configured approver on that submission or a same-company administrator. |

### What the system keeps separate

```text
Form Builder schema → published form version → validated submission
Formula Library draft → passing code test → immutable published formula version
Published formula version + field mappings → server-calculated form result
Compensation profiles + verified statutory inputs + approved rules
  → assessed payroll period → approval → payment safeguard → finalization → payslip
```

The code editor and preview share the server calculation path with submissions. Custom code runs in the isolated QuickJS worker with only declared JSON inputs and decimal arithmetic. Payroll retains its own authorization, tenant checks, audit history and finalization controls.

## Document-style form layouts

In **Form Builder → Design**, use the **Document layout** controls in the left palette. Click or drag **Document header**, **Info card**, **Tabbed section**, **Totals panel**, or **Action bar** into the canvas, then select the item to edit its properties. A document header uses your company name and configured logo; its prefix appears in numbers such as `DOC-2026-000001`. Numbers are assigned per company and year when an authenticated submission is saved. Existing forms keep their current layout unless you enable these options.

Add one to three information cards for compact label and value groups. Give tabs icons as needed. In a Details/Grid tab, choose calculated form fields for **Sub total**, **Tax total**, and **Grand total**; calculate those fields from grid columns using the existing decimal-safe formula builder. Choose a currency field or use the company's currency. The server recalculates values before saving, so displayed totals are only a preview. The row menu offers duplicate, move, and delete when the tab permits editing. The action bar only shows actions supplied by the application and allowed by the current status and permissions.
# Purchase requisitions and record activity

In **Form Library**, select **Create purchase requisition**. Enter the grand total that triggers an extra business administrator approval, then create and publish the form. The new form uses the same Builder as other forms: edit the cards, tabs, item columns, and workflow in a new draft version before republishing. Its `PR-year-sequence` number is assigned by the server when submitted.

The requester fills in delivery and purchase details, adds items, and submits. Quantity, price, and tax percentage feed the row calculations; the server recalculates all totals and ignores browser totals. The manager reviews first. If the stored grand total exceeds the configured threshold, the workflow requests an additional business administrator approval. Rejection requires a reason. The requester can withdraw only before any approval decision. The requisition PDF is available from the record view; unapproved copies carry **DRAFT - NOT FOR PAYMENT**.

Open a submission from **Submissions** to see its status path, approval actions, item lines, and **Activity**. Activity shows recorded status changes and internal notes. **Log note** adds an append-only internal note for people authorized to read that record. **Send message** is a placeholder. Payroll periods show the same status path and activity panel on their breakdown screen; payroll permissions and finalization checks still apply.
