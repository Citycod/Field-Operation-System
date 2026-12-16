# Payroll YTD assessment and TEST hand calculations

The `annualized_current_period` rule now uses **verified cumulative** taxable earnings and reliefs. For an employee with `n` assessed payroll months in the tax year:

1. Project the cumulative amounts to an annual basis: `annualized amount = YTD amount × 12 ÷ n`.
2. Apply the **approved, effective-dated rule version** to the annualized amounts.
3. Compute tax due to date: `annual tax × n ÷ 12`.
4. Withhold `max(0, tax due to date − PAYE already withheld)`.

All arithmetic uses the approved decimal policy. The statutory snapshot records cumulative taxable earnings, employee pension, PAYE withheld, assessment months, annualized amounts and tax due to date. Existing separate verification of statutory inputs, approved rules, independent workflow approval, payment authorization and finalization controls remain required. A first in-platform month needs independently verified opening evidence, including explicit zero balances and assessed-month count. A July new hire with verified zero opening starts at month count 1.

These are **TEST FIGURES**, using the existing synthetic TEST rule bands and 8% employee pension configured in test fixtures. They do not set production tax rates.

| Employee | Monthly gross | Pension | Annual chargeable income | Annual PAYE | January PAYE | February PAYE | March PAYE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 90,000.00 | 7,200.00 | `(90,000−7,200)×12 = 993,600` | `(993,600−800,000)×15% = 29,040` | 2,420.00 | 2,420.00 | 2,420.00 |
| B | 450,000.00 | 36,000.00 | `(450,000−36,000)×12 = 4,968,000` | `2,200,000×15% + 1,968,000×18% = 684,240` | 57,020.00 | 57,020.00 | 57,020.00 |
| C | 2,500,000.00 | 200,000.00 | `(2,500,000−200,000)×12 = 27,600,000` | `2,200,000×15% + 9,000,000×18% + 13,000,000×21% + 2,600,000×23% = 5,278,000` | 439,833.33 | 439,833.34 | 439,833.33 |

For C, February cumulative tax due is `5,278,000×2÷12 = 879,666.67`; subtract January's `439,833.33` to withhold `439,833.34`. March cumulative tax due is `1,319,500.00`; subtract `879,666.67` to withhold `439,833.33`. The cent variation reconciles cumulative rounding.

**Mid-year raise:** B receives 450,000 monthly through June and 500,000 in July, with July pension of 40,000. July YTD taxable earnings are `6×450,000 + 500,000 = 3,200,000`; YTD pension is `6×36,000 + 40,000 = 256,000`. Annualized chargeable income is `(3,200,000−256,000)×12÷7 = 5,046,857.14`. Tax due through July is `407,420.00`; prior PAYE is `6×57,020 = 342,120`; July withholding is `65,300.00`.

The [Joint Revenue Board's 2026 personal income tax guidance](https://cms-api.jrb.gov.ng/api/news-document-assets/file/2026-pit-guidelines-TJG3n9-T%20%281%29.pdf) calls for records of cumulative gross emoluments, reliefs, taxable emoluments and corresponding cumulative tax. The precise annualization method above follows the product owner's instruction; business approvers must validate how nonrecurring reliefs and midyear hires are treated before using a rule for real payroll.
