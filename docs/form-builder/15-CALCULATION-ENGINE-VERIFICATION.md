# Calculation engine verification

Report date: December 10, 2026 (Africa/Lagos). Scope: verification only, including checks performed before the environment refresh during this task. No implementation fixes.

**Result: core calculation checks pass, but Builder/Renderer/server consistency is not fully correct. Two supplemental probes fail. Do not classify the platform as production-ready on this evidence.**

Classification used throughout: **PASS** = directly verified; **FAIL** = tested behavior failed; **NOT VERIFIED** = insufficient evidence; **BLOCKED** = environment prevented a check; **BUSINESS DECISION REQUIRED** = technical support does not establish an approved policy. A source-inspection finding is identified as such rather than reported as an executed test.

## 1. Repository baseline and scope

Verified branch: `feat/form-builder-ux-redesign`.

Verified HEAD: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`.

There were 48 pre-existing modified/untracked files when enumerating untracked directories into individual files. Nothing was staged. The complete status was inspected at the start and again after the environment refresh. It contains substantial Stage 2/3 implementation, reports 10–14, screenshots and the isolated Stage 4B preparation tools. This report does not attribute that work to this verification task.

Reviewed reports 10–14 alongside current calculation source and tests. Report 10 describes historical gaps; reports 11/12 describe implemented decimal expressions and authoring. Reports 13/14 describe proposed isolation and preparation, not a working code runtime. Current source still rejects code calculations. None of those reports was changed.

Inspected the advanced expression parser/evaluator, legacy evaluator, scoped schema graph/evaluator, draft/publish validation, Builder authoring/testing, Renderer rules/calculation ordering, and SubmissionService preparation/recomputation. Form Engine continues to use generic contracts without a Supabase dependency. No hosted forms, databases, environment credentials or Visitor Registration configuration were accessed.

## 2. Actual toolchain

| Item | Evidence and classification |
| --- | --- |
| Package manager | **PASS:** pnpm workspace, `pnpm-lock.yaml` lockfile version `9.0`, root scripts use pnpm; executable version `12.23.0`. Root requires pnpm >=9 and has no exact `packageManager` pin. |
| Supported Node range | **PASS:** root `package.json` declares `>=20.0.0 <23.0.0`. |
| Default system Node | `v26.13.1`, outside the supported range. It was inspected, not used to claim the following test/typecheck passes. |
| Verification Node | **PASS:** portable official Node `v22.24.0`, invoked by explicit executable path for the selected tests, supplemental probes and typechecks. System Node was not replaced. |
| Dependencies | Existing installation used unchanged. No package add/install, upgrades, lockfile changes, security-policy changes, cache deletion or dependency-folder deletion. Vitest reports `2.1.9`. |
| Fresh frozen-lockfile installation | **NOT VERIFIED:** not repeated in this task. Reports 11/12 retain the earlier installation limitation. Running the installed tree successfully is not proof of a fresh install. |

The initial sandboxed download could not connect. A permitted external download obtained the official Node 22 ZIP, verified against its published SHA-256 (`4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366`). Temporary storage was lost across the environment refresh. The final web typecheck used a restored official standalone `win-x64/node.exe`, independently verified against the version-specific published SHA-256 (`f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825`). Both executables reported `v22.24.0`. Downloads were confined to temporary storage; no dependency was introduced into the repository.

## 3. Exact existing-test commands and results

Before the environment refresh, PowerShell setup was:

```powershell
$node22 = Join-Path $env:TEMP 'field-calculation-verification-node22\node-v22.24.0-win-x64\node.exe'
& $node22 --version
# v22.24.0
pnpm --version
# 12.23.0
```

Run each command from the directory stated below. These invoke installed tools directly through Node 22; pnpm's standalone executable is not the test runner.

### Form Engine — PASS

Working directory: `packages/form-engine`.

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/advanced-calculations.test.ts src/__tests__/calculation-evaluator.test.ts src/__tests__/formula-evaluator.test.ts src/__tests__/rules-validation.test.ts src/__tests__/validation.test.ts src/__tests__/hardening.test.ts --maxWorkers=1 --minWorkers=1
```

122 passed, 0 failed, 6 files; exit 0; reported duration 6.38 seconds. Per-file counts: advanced calculations 10, calculation evaluator 17, formula evaluator 21, rules validation 5, validation 25, hardening 44.

### Form Builder — PASS

Working directory: `packages/form-builder`.

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/calculation-ux.test.tsx src/__tests__/dropdown-formula-lookup.test.tsx src/__tests__/ux-redesign.test.tsx src/__tests__/builder.test.tsx --maxWorkers=1 --minWorkers=1
```

42 passed, 0 failed, 4 files; exit 0; duration 38.25 seconds. Per-file counts: calculation UX 8, dropdown/formula/lookup 6, UX redesign 5, builder 23.

Initial restricted execution failed before collecting tests because esbuild could not read a parent directory while resolving the existing Vite configuration. The same command passed with the permitted filesystem access. This was a config-loader/environment failure, not a failed calculation assertion; no application fix or dependency change was made.

### Form Renderer — PASS

Working directory: `packages/form-renderer`.

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/renderer-rules.test.tsx src/__tests__/renderer.test.tsx --maxWorkers=1 --minWorkers=1
```

33 passed, 0 failed, 2 files; exit 0; duration 9.21 seconds. Per-file counts: renderer rules 6, renderer 27. Used the permitted config-bundler filesystem access.

### SubmissionService and FormService — PASS

Working directory: `apps/web`.

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/lib/services/__tests__/submission-service.test.ts src/lib/services/__tests__/form-service.test.ts --maxWorkers=1 --minWorkers=1
```

69 passed, 0 failed, 2 files; exit 0; duration 4.37 seconds. SubmissionService 33, FormService 36. These are synthetic local repository/service tests, including authorization/persistence behavior, not hosted database tests. Used the permitted config-bundler filesystem access.

**Existing-test total: 266 passed, 0 failed across 14 files.** No selected test was skipped. Vite emitted its existing CJS Node API deprecation warning.

## 4. Supplemental verification probes

To cover gaps in the existing assertions, a temporary TypeScript probe file was bundled against actual source with the already-installed esbuild. It imported `evaluateAdvancedExpression`, `evaluateSchemaCalculations`, `validateSchemaCalculationGraph`, Builder `testCalculation`, actual `FormRenderer`, Renderer `validateValue`, and actual `SubmissionService`. React `renderToStaticMarkup` inspected the actual Renderer output. Server probes called the existing preparation method on a service with inert repositories; no write method or hosted service was invoked.

Commands from the repository root, using the Node 22 setup above:

```powershell
$verifyDir = Join-Path $env:TEMP 'field-calculation-verification-node22'
& $node22 (Join-Path $verifyDir 'build-probes.cjs')
& $node22 (Join-Path $verifyDir 'calculation-probes.cjs')
```

**Final result: 58 PASS, 2 FAIL, 60 probes; probe process exit 1.** The build command exited 0. Tests ran under `v22.24.0`. These are separate from the 266 existing Vitest tests and are not permanent regression tests. Temporary files were lost in the environment refresh; the two failing cases are described precisely below for reproduction. No temporary harness was written into application source.

Initial harness retries corrected a module-resolution path and a synthetic fixture that incorrectly used `setValue` on its own condition field. Existing schema validation correctly rejected that fixture. The final consistency probe uses a separate trigger field, passes schema inspection, renders actual controls and fails on output equality. The final two failures are application observations, not those earlier harness issues.

### Calculation feature matrix

| Area | Classification and direct evidence |
| --- | --- |
| Addition/subtraction/multiplication/division | **PASS:** legacy tests and decimal probes; `7+3 = 10.00`, `7-10 = -3.00`, `-3*2.5 = -7.50`, `7/2 = 3.50`. |
| Parentheses/precedence | **PASS:** decimal `2+3*4 = 14.00`, `(2+3)*4 = 20.00`; legacy precedence tests also pass. |
| Decimal literals/large inputs | **PASS:** `0.1+0.2 = 0.30`; exact string `9007199254740993.11 + 0.01 = 9007199254740993.12`. |
| Local variables | **PASS:** variables resolve independently of declaration order; `third = first/3`, `first = 1`, `third*3 = 1.00`. Existing tests cover boolean variables and dependencies on calculated fields. |
| Field references/dependencies | **PASS:** form/current-row scope, stable ID/key references, reverse definition order and supplied-result replacement covered by executed tests. |
| Comparisons/logical expressions | **PASS:** numeric/category comparisons, AND/OR/NOT and symbolic logical operators exercised by existing tests and probes. Ordered comparisons require decimal operands; conditions require booleans. This is a restricted expression language, not JavaScript coercion. |
| IF/nested IF/ternary | **PASS:** nested conditions and nested ternary; `false ? 1/0 : true ? 4 : 5 = 4.00`. |
| Lazy/short-circuit evaluation | **PASS:** unselected division-by-zero branches do not execute; false AND / true OR short circuit. Schema validation still rejects unknown references in an unselected branch. |
| Supported functions | **PASS:** parser's complete allowlist is `IF`, `SUM`, `MIN`, `MAX`, `COUNT`; arithmetic probes return `SUM(0.1,0.2,0.3)=0.60`, `MIN(-3,2,1)=-3.00`, `MAX(-3,2,1)=2.00`, `COUNT(0,-1,2)=3.00`. No claim of other functions. `ABS` and `ROUND` are rejected. |
| Function arguments | **PASS:** `SUM()`, malformed IF arity, `COUNT("x")` and `MIN(true,1)` rejected. Expression COUNT evaluates numeric arguments; it is not SQL COUNT or a general text/nonempty counter. Configured grid COUNT counts rows, including empty-grid zero. |
| Syntax/missing/type errors | **PASS:** invalid expression, missing/unknown names, undefined/null/empty values, boolean/object/array arithmetic, NaN/Infinity/hex/exponent strings and zero division rejected. Undefined local-variable names become unresolved references, not ambient JS variables. |
| Cycles | **PASS:** self key/ID, indirect field and variable cycles rejected. Executed graph probe rejects row → aggregate → row dependency, including publication validation without real rows. |
| Failure clearing | **PASS:** a failed expression clears independent and dependent calculated form/row outputs to null, including supplied stale values; input objects remain unchanged. |
| Legacy compatibility | **PASS with limitation:** legacy Number outputs and existing successful formula fixtures remain compatible. A missing operand in legacy basic add still permits a partial numeric result (example `a=5`, missing `b` → `5`). This is preserved behavior, not strict financial validation. |

### Decimal/financial behavior

The following values were obtained using a synthetic policy: scale 2, significant digits 40, explicit named mode, result rounding. They approve no business policy.

| Mode | `1.005` | `-1.005` | Classification |
| --- | --- | --- | --- |
| half-up | `1.01` | `-1.01` | PASS |
| half-even | `1.00` | `-1.00` | PASS |
| down (toward zero) | `1.00` | `-1.00` | PASS |
| floor | `1.00` | `-1.01` | PASS |
| ceil | `1.01` | `-1.00` | PASS |

**PASS:** output scales 0/2/6 return `2`, `2.00`, `2.000000`. `1/6` returns `0.17`. With result rounding, `(1/3)*3` returns `1.00`; with each-operation scale rounding it returns `0.99`. A separate calculated field `a=1/3` stores `0.33`; downstream `b=a*3` returns `0.99`. A local variable holding `1/3` retains working precision within its owning field and can produce `1.00` when multiplied by 3.

Source inspection confirms explicit significant-digit precision applies even with result rounding: this is bounded decimal arithmetic, not unlimited precision. Policy bounds are scale 0–20, significant digits 20–100 with digits greater than scale. Numeric size and exponent bounds also apply. Arbitrary financial precision and recovery of precision already lost in JS Number inputs are not supported claims. Use exact decimal strings at financial boundaries. The current tests do not exhaust every allowed precision/scale combination.

### Details/Grid behavior

**PASS:** probes evaluate independent row chains `base = row.qty * fields.rate`, `amount = row.base * 2`, a form aggregate over amount and a downstream form total. At rate `0.10`, input-state changes give:

| State | Per-row amounts | SUM |
| --- | --- | --- |
| Empty | none | `0.00` |
| Add qty 1 | `0.20` | `0.20` |
| Add second qty 3 | `0.20`, `0.60` | `0.80` |
| Edit first qty to 2 | `0.40`, `0.60` | `1.00` |
| Delete first | `0.60` | `0.60` |
| Delete last | none | `0.00` |

**PASS:** nonempty MIN/MAX/COUNT return `0.20`/`0.60`/`2.00`; empty COUNT returns `0.00`. Empty MIN/MAX fail and clear derived outputs; they do not invent a minimum/maximum of zero. A failure also clears previously valid calculated row values and form aggregates.

The engine lifecycle table above uses successive synthetic row states. Existing Renderer tests separately exercise actual add/edit/delete controls, stable row identity and restrictions. **NOT VERIFIED:** a single fresh browser interaction test combining advanced calculated rows, all UI mutations and server persistence; the Stage 3 browser evidence remains historical. This task did not overwrite its screenshots.

## 5. Builder, Renderer and SubmissionService consistency

| Finding | Classification |
| --- | --- |
| Basic/Advanced authoring, scoped field insertion, variable editing, actionable dependency errors | **PASS:** executed calculation UX and existing Builder tests. |
| Sample testing uses shared engine | **PASS:** tested output `18.09`; source calls `evaluateSchemaCalculations`, no alternate arithmetic engine or save/API callback. |
| Formula/variable/policy save and reopen | **PASS:** actual Builder callback save, JSON round trip and remount preserve edits. **NOT VERIFIED:** fresh hosted database draft reopen. |
| Publish validation | **PASS:** executed tests reject missing references/cycles and accept configured valid expressions; FormService suite passes. **NOT VERIFIED:** new hosted publication. |
| Common decimal semantics | **PASS for matched, rule-free inputs:** actual Builder helper, actual Renderer markup and server preparation all produce `18.09` for `20.10 * 0.9`, replacing supplied `999`. |
| Invalid calculation blocks Preview and submission | **PASS for tested calculation errors:** Preview test clears output and suppresses success callback on zero division; server tests reject failed calculation without adding a record. |
| Authoritative server recomputation | **PASS:** existing service tests replace tampered top-level and row results; decimal rows `0.30`/`0.60` aggregate to `0.90` before local fixture persistence. |
| Consistency with rule-mutated inputs | **FAIL:** defect V-01 below. Sharing the engine does not ensure identical input preparation. |
| Validation rules depending on calculated values | **FAIL:** defect V-02 below. Recomputing values does not compensate for evaluating requirements before recomputation. |

Additional source-inspection differences: Builder sample testing runs the whole calculation graph, so an unrelated invalid calculation can block a selected sample. It does not apply Renderer `setValue` effects. Renderer applies presentation/validation rules after calculating; server sanitizes and type-validates inputs before calculation. Those wrappers are distinct even though the arithmetic function is shared. Legacy and versioned calculations deliberately return Number and fixed-scale string values respectively. No Code mode is operational.

## 6. Confirmed defects; no fixes applied

### V-01 — FAIL: Preview retains an obsolete result after setValue changes its input

Priority: high for forms that use `setValue` on calculation inputs.

Synthetic reproduction:

1. Numeric fields `trigger` and `amount`; calculated field `total` uses decimal expression `fields.amount * 2` with scale 2.
2. Rule: if `trigger > 0`, set `amount` to numeric `3`. Condition and target fields are different; schema inspection accepts the form.
3. Render actual `FormRenderer` with `trigger=1`, `amount=1`.
4. Actual displayed inputs: `amount=3`, `total=2.00`.
5. Pass displayed inputs to actual server preparation. Server recomputes `total=6.00`.

Probe assertion: displayed total must equal authoritative total. Actual failure:

```text
displayed input 3, Preview total 2.00, server total 6.00
'2.00' !== '6.00'
```

Source cause: `packages/form-renderer/src/form-renderer.tsx:83` calculates from `rawValue`; lines around 104 then apply `setValue` to inputs without recalculating that graph. Builder sample testing also does not apply those rule effects. This is an integration ordering defect; the matching-input decimal engine itself returned the correct values.

### V-02 — FAIL: server preparation misses a requirement driven by a calculated field

Priority: high for server-side conditional validation.

Synthetic reproduction:

1. Numeric field `amount`, calculated `total = fields.amount * 2`, optional text field `note`.
2. Rule: if calculated `total > 10`, require `note`.
3. Payload: `amount="10"`, tampered calculated `total="0"`, no note.
4. Shared engine recomputes `total="20.00"`. Renderer `validateValue` reports the required-note error using those computed fields.
5. Actual `SubmissionService.prepareAndValidateSubmission` returns successfully without note. Expected rejection does not occur.

Probe failure:

```text
Missing expected exception.
```

Source cause: `apps/web/src/lib/services/submission-service.ts:383` calls rule-based `validateSubmissionData` before the calculation at line 390. Sanitization removes client calculated values, and no second rule-validation pass occurs after the correct calculated results are assigned. Client tampering does not override the recomputed total; the defect is the timing of conditional validation.

This probe exercised actual service preparation without persistence. Existing submit methods use this preparation path, but a new HTTP/hosted-database exploit was not performed or claimed. A fix needs a reviewed ordering policy and regression tests; this verification task does not authorize one.

### Existing limitations and missing capabilities

- **PASS, observed compatibility limitation:** legacy basic operations can accept incomplete operands; these forms are not automatically decimal-safe or payroll-safe. No silent migration was performed.
- **NOT VERIFIED:** complete UI → API → database → reopened record consistency for all advanced configurations, production load and all supported policy bounds.
- **NOT VERIFIED / not implemented:** isolated JS/TS execution, reusable formula repositories, payroll finalization, statutory policies, payslips or employee contracts. Reserved contracts and preparation tools are not runtime implementation. No sandbox was provisioned.

## 7. Business decisions still required

**BUSINESS DECISION REQUIRED:** currency/output scales; significant-digit working precision; half-up versus half-even or directional rounding; each-operation versus result rounding; component-to-total reconciliation; treatment of rounded dependent-field inputs; missing/optional financial values; and explicit migration/conversion of legacy Number dependencies.

**BUSINESS DECISION REQUIRED:** future payroll/tax effective dates, rule versions, validation, approval and finalization policy. The synthetic arithmetic fixtures establish no tax rates, legal compliance, accounting policy or payroll readiness.

## 8. Typechecks, build and verification limits

From the repository root, each command below ran sequentially under Node 22.24.0, with no emitted files or incremental cache writes:

```powershell
& $node22 node_modules/typescript/bin/tsc --project packages/form-engine/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-builder/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-renderer/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project apps/web/tsconfig.json --noEmit --incremental false
```

**PASS:** all four exited 0 with no type errors. The first web typecheck's completion output was lost during the environment refresh, so it was repeated with the restored `$node22 = Join-Path $env:TEMP 'field-calculation-verification-node22\node.exe'`; explicit final output was `Web typecheck exit code: 0`. The other three completion results were captured before the refresh.

**NOT VERIFIED:** production build, full workspace suite, fresh browser session/responsive checks, new hosted E2E/RLS/database checks and fresh dependency installation. These were deliberately omitted to keep the task focused and resource use low, preserve hosted data and avoid duplicating historical evidence. No Next development server or production build was started. No Stage 4 security acceptance result is inferred from these tests.

**BLOCKED, resolved for focused testing:** original default-toolchain mismatch was bypassed with a portable supported runtime, and the filesystem config-loader restriction was resolved with permitted read access. Neither blocker was hidden by changing application code or disabling package security policies.

## 9. Preservation, changed files and exact Git status

Only `docs/form-builder/15-CALCULATION-ENGINE-VERIFICATION.md` was created in the repository for this task. All application files, tests, existing reports, screenshots, dependency manifests and lockfile were left untouched. No existing file was staged, removed or replaced. Temporary synthetic probes and portable Node downloads were outside the repository. No commit, push, merge, deploy or hosted-data modification occurred. Visitor Registration and blue branding were untouched.

The complete pre-existing Git status still matched the start-of-task listing before adding this report. A fresh 48-file SHA-256 snapshot was taken after the environment refresh for the final preservation comparison. The original in-memory start-of-task hash snapshot was not retained across that refresh: **NOT VERIFIED** as a full initial-to-final bytewise audit. Preservation is supported by the read-only application workflow, matching full status and the final interval hash comparison; do not misrepresent the latter as a retained initial snapshot.

**PASS:** all 48 pre-existing file hashes matched the post-refresh snapshot at final comparison; none was removed. `git diff --check` exited 0, with the existing lockfile LF/CRLF warning. Nothing is staged. Branch and HEAD remain as recorded above.

Exact `git status --short --untracked-files=all` (includes preserved work from earlier stages):

```text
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
 M pnpm-lock.yaml
?? "Field Workforce & Operations Management Platform (1).html"
?? "Field Workforce & Operations Management Platform.html"
?? PLATFORM_OVERVIEW.md
?? THIRD_PARTY_NOTICES.md
?? docs/form-builder/10-PAYROLL-CALCULATIONS-GAP-ANALYSIS.md
?? docs/form-builder/11-STAGE2-CALCULATION-CONTRACTS.md
?? docs/form-builder/12-STAGE3-CALCULATION-UX.md
?? docs/form-builder/13-STAGE4A-RUNTIME-ARCHITECTURE.md
?? docs/form-builder/14-STAGE4B-FEASIBILITY.md
?? docs/form-builder/15-CALCULATION-ENGINE-VERIFICATION.md
?? docs/form-builder/stage3-qa/builder-1024.png
?? docs/form-builder/stage3-qa/builder-390.png
?? docs/form-builder/stage3-qa/calculation-test.png
?? docs/form-builder/stage3-qa/desktop-builder.png
?? docs/form-builder/stage3-qa/grid-row-calculation.png
?? docs/form-builder/stage3-qa/inspector-390.png
?? docs/form-builder/stage3-qa/inspector-768.png
?? docs/form-builder/stage3-qa/renderer-preview.png
?? packages/form-builder/src/__tests__/calculation-ux.test.tsx
?? packages/form-builder/src/advanced-calculation-editor.tsx
?? packages/form-builder/src/calculation-authoring.ts
?? packages/form-builder/tests/calculation-evidence.cjs
?? packages/form-builder/tests/calculation-evidence.tsx
?? packages/form-engine/src/__tests__/advanced-calculations.test.ts
?? packages/form-engine/src/rules/advanced-expression.ts
?? packages/form-engine/src/rules/schema-calculations.ts
?? packages/form-engine/src/schema/calculation-contracts.ts
?? tools/stage4b-feasibility/feasibility.test.mjs
?? tools/stage4b-feasibility/preflight.mjs
?? tools/stage4b-feasibility/result-binding.mjs
```

Stop here. Implementation fixes and further stages require the owner's approval.
