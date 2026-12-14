# Stage 2: calculation contracts and decimal arithmetic

Date: December 9, 2026. Stage 2 implementation only. Blue branding is retained. No hosted form data, payroll module, document generation, advanced editor or custom code runtime was implemented.

## Dependency and license

The engine declares the exact dependency `decimal.js` 10.6.0. It is licensed under MIT: commercial use and distribution are allowed, with retention of the copyright and license notice. See [upstream license](https://github.com/MikeMcl/decimal.js/blob/v10.6.0/LICENCE.md), [API documentation](https://mikemcl.github.io/decimal.js/) and the repository's `THIRD_PARTY_NOTICES.md`.

The package and integrity entry already existed transitively in the lockfile. This change declares it as a direct engine dependency. The offline pnpm add/install attempts failed because local registry metadata was missing (the first sandbox install also could not open the external store lock). For verification, the package's existing cached installation was linked into the engine's ignored node_modules directory. No dependency source was vendored or downloaded, no supply-chain check was disabled, and a fresh frozen-lockfile install has not been verified on this machine.

## Compatibility and opt-in behavior

`FormSchemaV1` remains the saved form contract. `CalculationConfig.execution` is optional:

- Absent: retain the existing arithmetic parser and Number evaluator, including its successful-result format and rounding semantics. These legacy calculations are not advertised as decimal-safe.
- `{ version: 2, language: "expression", policy, variables? }`: use the new typed decimal expression evaluator and decimal-string outputs.
- JavaScript/TypeScript contracts reserve immutable formula-version and input/output references for a later isolated runtime. Stage 2 refuses their validation/execution with an unavailable-runtime error. There is no eval, Function, JavaScript execution or TypeScript compiler service.

Existing schemas are not rewritten or migrated. Existing successful calculations retain their legacy result type. Failed legacy calculations now block submission instead of storing an incomplete result, as explicitly required for Stage 2. Direct legacy evaluation rejects cyclic dependencies, including self-references, and refuses versioned contracts that lack schema scope.

Published version immutability and submission version references use the existing platform implementation. Formula and policy configuration are captured in that immutable schema snapshot; independent reusable formula-version tables and execution ledgers remain Stage 4 work.

## Example contract

The following is a synthetic configuration example, not an approved payroll policy:

```json
{
  "operation": "custom",
  "formula": "IF(eligible AND fields.amount > 0, adjusted, 0)",
  "execution": {
    "version": 2,
    "language": "expression",
    "policy": {
      "id": "example-policy-version-1",
      "scale": 2,
      "significantDigits": 40,
      "rounding": "half-even",
      "roundingStage": "result"
    },
    "variables": {
      "adjusted": "fields.amount * 0.9",
      "eligible": "fields.category == 'staff'"
    }
  }
}
```

`variables` defines local named expressions, not JavaScript assignment statements. Declaration order does not determine evaluation order. Variables can produce decimals, strings or booleans. Local decimal intermediates retain working precision until their owning field's output boundary.

## Expression language and scopes

- Decimal literals, field references, local variables, strings and boolean literals.
- Arithmetic: `+`, `-`, `*`, `/`, unary signs and parentheses.
- Comparisons: `<`, `<=`, `>`, `>=`, `==`, `!=`, `===`, `!==`. Equality does not coerce unrelated types. Ordered comparisons require decimals.
- Boolean operators: `AND`, `OR`, `NOT`, `&&`, `||`, `!`. Conditions must be boolean, not numeric truthiness.
- Lazy nested conditionals: `IF(condition, thenExpression, elseExpression)` and `condition ? thenExpression : elseExpression`. An unselected branch is not executed. Boolean operators short-circuit.
- Expression functions: `SUM`, `MIN`, `MAX`, `COUNT` over explicit numeric arguments. Existing operation configuration also supports aggregates from a Details source such as `items.amount`; this is the way to aggregate repeating rows, rather than arbitrary array access.
- Form scope: bare field keys/IDs or `fields.key`. Row scope: `row.key` or a bare row field reference; use `fields.key` explicitly when a row expression needs a form field.
- Other row values are not implicitly accessible. Cross-row calculations use explicit aggregate sources. Unknown references, unsafe names, invalid operators and unknown functions fail.

Named expressions, fields, individual row calculations and aggregates participate in dependency resolution. References in all branches are checked structurally, so an unknown field or cycle is rejected even if its branch would not run. Missing values in a valid but unselected branch do not cause evaluation errors. Local variable cycles, field key/ID cycles and form-to-row-to-aggregate cycles are rejected.

Technical limits bound expression size, token count, nesting, local-variable count, decimal input length and numeric magnitude. These are implementation limits, not financial policy decisions. General loops, statements, imports, functions, arbitrary property traversal, network access and database access are not expression-language features.

## Financial policy: no implicit business defaults

Every new decimal contract requires a policy identifier, output scale, working significant digits, rounding mode and rounding stage. Supported modes are half-up, half-even, down (towards zero), floor and ceil. Technical validation currently allows scale 0–20 and working precision 20–100, greater than the output scale. No choice is automatically approved for tax, pension or payroll.

The business owner must approve:

1. Currency and output scale for each component.
2. Rounding mode, including negative adjustments and ties.
3. Whether to round each arithmetic operation to output scale or round at the calculated field boundary.
4. Working precision and acceptable treatment of repeating division.
5. Reconciliation rules for component totals, tax periods and adjustments before payroll work starts.

Decimal.js uses the explicit working precision and rounding mode during arithmetic in both modes. `roundingStage: result` avoids additional scale-rounding inside an expression; each completed calculated field is still rounded to its policy scale before dependent fields use it. `each-operation` additionally scale-rounds each arithmetic operation. Neither mode means unlimited precision or absence of intermediate significant-digit rounding.

Financial boundaries use plain decimal strings and outputs use fixed-scale strings. Numeric browser controls retain entered strings when a schema opts into versioned calculations. Legacy numeric controls keep their original number behavior. Existing callers can supply safe finite numbers, but information already lost in a Number cannot be recovered; decimal strings are required for exact external financial input. Exponent/hex syntax, NaN, Infinity, booleans in arithmetic, missing required operands and unsafe large Number inputs are rejected. No missing input is silently converted to zero in the decimal evaluator. Empty sum and count aggregates yield zero; empty minimum/maximum fail.

## Shared execution and failure handling

`evaluateSchemaCalculations` is the common engine boundary used by the renderer and SubmissionService. It:

1. Copies source data and discards supplied calculated values.
2. Creates separate result slots for top-level fields and each Details row.
3. Validates references and orders the dependency graph.
4. Evaluates rows and form fields in dependency order; aggregates consume recomputed row values.
5. Returns structured errors with code, path and message.
6. Clears all calculated results to null if any calculation fails, including derived outputs that could otherwise become stale.

Preview displays calculation errors and blocks its success callback. Runtime blocks submission on the same errors. The server ignores supplied derived values, recomputes before persistence/approval creation and rejects errors. Required calculated grid columns are checked through successful computation rather than accepting browser output. Existing tab-key and legacy tab-ID submission payloads are supported. This is the minimal shared runtime wiring necessary for Stage 2; the Stage 3 editor experience has not begun.

No payroll finalization service currently exists. Future finalization must require a successful authoritative evaluation with pinned versions; this stage does not claim to implement that business gate. Workflow rule comparisons and legacy arithmetic have not been converted into a payroll accounting system.

## Verification report

Focused tests use one worker and synthetic local fixtures:

| Area | Result |
| --- | --- |
| Engine: advanced calculations, legacy calculations/formulas, schema/rules validation, hardening | 122 tests passed across 6 files |
| Web: submission service, form service, submission/public routes, authentication route policy | 96 tests passed across 5 files |
| Renderer: runtime/Preview and renderer regressions | 33 tests passed across 2 files |

Coverage includes exact decimal strings, negative ties, rounding stages, nested lazy conditions, boolean variables, dependency ordering, direct/indirect cycles, computed rows and aggregates, invalid input, stale-result clearing, rejection before persistence, legacy output compatibility and refusal of JS/TS execution.

Initial checks exposed an outdated test permitting division-by-zero persistence and a prototype-key renderer regression. The former now asserts rejection with no new record; the latter was fixed and the renderer suite rerun successfully. The first renderer package typecheck found stale engine declaration exports; a lightweight engine TypeScript compile refreshed ignored declarations before rechecking.

No production build, browser session, local server, database test or hosted verification was run. No Visitor data, migrations, permissions, branding or unrelated functionality was changed. Commit, push, merge and deployment remain prohibited without approval. The Stage 1 report, platform overview and two standalone HTML files remain preserved untracked files.

Stage 3 authoring/testing UX, standalone formula version storage, isolated code execution, payroll, statutory research, payslips, contracts and Preview provisioning remain future stages.

Final checks: engine, renderer and web TypeScript checks passed after refreshing the engine's ignored declaration output. `git diff --check` passed. Total final focused test coverage: 251 passing tests across 13 files. A generated tracked TypeScript cache was restored to its original bytes; no generated caches are included in the changes.

## Changed files and exact Git status at Stage 2 completion

Branch remains `feat/form-builder-ux-redesign`; HEAD remains `5db1cfac55f25d0e7625cce0d6bafca2872244ad`. No staged changes. The `M` entries below are modified tracked files. The new Stage 2 files are THIRD_PARTY_NOTICES.md, this report and the four new engine files; the other four untracked files predate this stage and were preserved.

```text
 M apps/web/src/lib/services/__tests__/submission-service.test.ts
 M apps/web/src/lib/services/submission-service.ts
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
?? packages/form-engine/src/__tests__/advanced-calculations.test.ts
?? packages/form-engine/src/rules/advanced-expression.ts
?? packages/form-engine/src/rules/schema-calculations.ts
?? packages/form-engine/src/schema/calculation-contracts.ts
```
