# Isolated Custom Code Progress

Date: 2026-12-15

## Implemented in this slice

- Added `quickjs-emscripten` 0.32.0 and `decimal.js` 10.6.0. Both packages are MIT licensed; TypeScript 5.9.3 was already in the workspace dependency graph.
- Added a fresh QuickJS runtime per request, created inside a separate Node worker thread. QuickJS has a 16 MiB runtime memory limit and 512 KiB VM stack limit. A worker timer terminates execution after 1 second; the VM also interrupts at 850 ms. The Node worker has separate memory and stack limits.
- User code receives only JSON inputs. The QuickJS context does not receive host callbacks, environment variables, network APIs, or database clients. Script-visible `eval`, `Function`, and constructor access paths are disabled. `process.env` access throws. A trusted `Decimal` implementation is loaded inside QuickJS; decimal values pass as strings.
- JavaScript and TypeScript can be authored and tested from Formula Library. TypeScript is transpiled before draft persistence; source and compiled JavaScript are stored and hash checked in the existing versioned `formula_versions.snapshot_jsonb` contract with a `quickjs-v1` engine marker. Existing tenant and author permissions apply. This uses the existing generic storage; no migration was added.
- Code formula versions are excluded from the synchronous expression formula picker because they are not yet integrated into schema calculation execution.

## Focused verification

Node.js: 22.24.0.

Executed:

```text
node apps/web/node_modules/vitest/vitest.mjs run apps/web/src/lib/services/__tests__/custom-code-service.test.ts
```

Result: 9 tests passed. Covered JavaScript, TypeScript, Decimal arithmetic, decimal-string output enforcement, a configurable sample tax formula, infinite loop interruption, QuickJS memory-cap rejection, `process.env`, disabled dynamic evaluation/Function access, and save-time import rejection.

Typecheck executed:

```text
node apps/web/node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json
```

Result: passed (exit code 0).

The FormulaLibraryService suite was attempted with the repository Vitest config but Vitest/esbuild could not load that config in this restricted workspace process. The exact failure was `Cannot read directory "../../..": Access is denied.` The added formula-version round-trip test therefore remains unverified by Vitest.

## Not complete / blockers

- The Builder does not yet bind a code version to a calculated field or expose field/variable input mapping for code. Formula Library code authoring and testing are available; execution as a form calculation is intentionally not enabled.
- Submission and renderer calculation engines are synchronous. A killable worker is asynchronous. Integrating code into submissions and preview requires a shared asynchronous dependency evaluator so code outputs and downstream formulas use the same ordering and semantics. No client-only or payroll-specific bypass was added.
- Payroll finalization remains blocked by `PayrollService`: it rejects review/approval/finalization until approved statutory rules and an authorized existing workflow binding are present. This implementation did not bypass that guard, add tax rates, or modify hosted payroll data.
- No submit → approve → finalize → payslip proof was produced. No browser screenshots, live test-company proof, migration, or deployment were performed.
- Expense and contract flows were not changed in this implementation slice.

## Production packaging note

Next.js production build completed after the formula-library UI extension on Node.js 22.24.0. The generated route trace includes the worker entry file. Deployment packaging still needs a standalone-runtime check proving the worker entry and QuickJS/decimal dependencies are present and resolvable before enabling production execution.
