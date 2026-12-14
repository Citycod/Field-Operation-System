# Stage 3: calculation authoring and shared runtime integration

Date: December 9, 2026.

This stage exposes the Stage 2 calculation contracts in the existing Form Builder. Blue branding, the existing builder navigation and the shared schema remain in place. No Stage 2 engine semantics were changed. No hosted records or Visitor Registration Form configuration were accessed.

## Implemented behavior

- Basic and Advanced calculation controls in the existing field/column properties inspector.
- Existing operation and arithmetic-formula editing remains available for legacy configurations; opening a form does not migrate its calculations.
- Basic decimal operations include add, subtract, multiply, divide, SUM, MIN, MAX and COUNT, with ordered input selection and repeating-table sources.
- Explicit decimal policy editing. A business policy identifier, output scale, working digits, rounding mode and rounding stage must be supplied; enabling Advanced does not silently select a financial policy.
- Advanced expression editing with comparison/logical insertion controls, nested IF guidance, local named expressions, syntax/configuration errors and dependency visibility.
- Searchable field/variable browser showing labels, reference keys, types and form/current-row/local-variable scope. Self references and file values are excluded from offered field inputs. Typed invalid references and indirect cycles are reported by the engine and blocked at publication.
- References can be inserted into the main expression or a selected local variable. Removing a variable reports remaining broken references rather than rewriting business logic.
- Local sample testing with labeled form inputs, boolean selections and editable sample rows. A JSON table input remains available under an advanced disclosure. Tests run the complete current schema, including dependent calculations, through the same engine used by Preview and server submission; no API or save callback is invoked.
- Sample output is invalidated when inputs or configuration change. Malformed sample JSON returns an error; failed tests display errors instead of a successful output.
- Calculation settings persist inside the existing schema. Draft callback save/reopen tests retain edited expressions, variables and policy. Publication validation continues through the existing engine/service boundary.
- Advanced reference renaming preserves scope-qualified references, local-variable names and quoted string constants when field keys are edited. No new calculation parser or arithmetic implementation was added in the builder.

The old Basic tester duplicated arithmetic, including division behavior. It now delegates to `evaluateSchemaCalculations`. Builder readiness also stops parsing versioned expressions with the legacy grammar; the Stage 2 engine remains responsible for that validation. These are authoring integration corrections, not changes to the approved Stage 2 arithmetic semantics.

## User flow

1. Select a calculated field or grid column in Design.
2. Use Basic for operations and input selection, or Advanced for expressions and variables.
3. When opting into decimal calculations, enter and apply the intended business policy explicitly.
4. Insert available references using the browser, add local variables if needed and resolve reported errors.
5. Expand Test with sample values, enter inputs/rows and run the calculation. No business records are created.
6. Preview the configured form, save the draft, reopen it and use the existing publication workflow.

Switching display modes does not automatically discard the current expression. Selecting a replacement basic operation explicitly replaces the expression and its local variables. An existing aggregate is identified in Advanced until the user chooses to replace it with an expression.

## Evidence of the actual interface

The evidence harness bundles and renders the actual `FormBuilder`, calculation inspector and shared renderer components, with a synthetic local fixture and a temporary loopback static server. It does not use the hosted app, authentication credentials, database fixtures or a continuously running Next development server.

- [Desktop Form Builder](stage3-qa/desktop-builder.png)
- [Calculation test in the actual properties inspector](stage3-qa/calculation-test.png)
- [Independent grid-row results](stage3-qa/grid-row-calculation.png)
- [Actual Builder Preview](stage3-qa/renderer-preview.png)
- [Full builder at 1024px](stage3-qa/builder-1024.png)
- [Full builder phone guidance at 390px](stage3-qa/builder-390.png)
- [Calculation inspector at 768px](stage3-qa/inspector-768.png)
- [Calculation inspector at 390px](stage3-qa/inspector-390.png)

Browser assertions verify matching tester/Preview output `18.09`, independent row results `0.20` and `0.60`, row-scoped field selection, no horizontal page overflow, usable narrow inspector widths, phone guidance with Preview access, and no browser page errors. Screenshots were visually inspected during implementation. The existing full builder still uses its intentional phone guidance state; the narrow inspector screenshots demonstrate the actual calculation component independently, not a newly implemented full mobile form editor.

Reproduce from the repository root:

```powershell
node packages/form-builder/tests/calculation-evidence.cjs
```

The harness uses installed development dependencies and Google Chrome. It shuts down the static server and browser when finished.

## Focused verification

All test commands use `--maxWorkers=1 --minWorkers=1`.

| Area | Final result |
| --- | --- |
| Calculation authoring, existing formula/lookup editing, guided UX and core builder regressions | 42 tests passed across 4 files |
| Submission service, FormService and authentication route policy | 75 tests passed across 3 files |
| Shared renderer and renderer-rule integration | 33 tests passed across 2 files |
| Browser component evidence | Passed |
| Builder and web typechecks | Passed, sequentially, with incremental output disabled |

New tests cover explicit policy setup, basic decimal selection, nested expressions/variables, local sample output, scoped insertion, missing references, circular publish rejection, edited-variable persistence/reopening and reference renaming. The last authoring run also covers labeled sample-row aggregate testing and rejection of malformed JSON samples. Existing submission tests verify authoritative recomputation and rejection before persistence; existing FormService tests cover the persistence/authorization boundary. The save/reopen authoring test uses a JSON-roundtripped local host callback, not a hosted database.

No full workspace test run, production Next build, hosted E2E test, migration, commit, push, merge or deployment was performed. Earlier failed checks were corrected before final reporting: one new test used the wrong accessible button name, and TypeScript caught unsupported test-query options and an insufficiently narrowed JSON sample type.

Final focused total: 150 passing tests across 9 files, plus the passing browser evidence script. `git diff --check` passed. Stage 2 calculation-engine source files were not edited during Stage 3.

## Fresh frozen-lockfile investigation

A fresh temporary directory received only the root/workspace package manifests, workspace configuration and current lockfile. It contained no node_modules tree, environment files or credentials. The working dependency installation was left untouched.

Command:

```powershell
pnpm --dir <temporary-manifest-copy> install --offline --frozen-lockfile --ignore-scripts
```

Result: exit 1. pnpm reported that the lockfile was up to date and skipped resolution, but its supply-chain metadata check could not finish:

```text
ERR_PNPM_META_FETCH_FAIL
ERR_PNPM_NO_OFFLINE_META: Failed to resolve @nodelib/fs.walk
in package mirror .../metadata-full/https%3A+registry.npmjs.org/@nodelib/fs.walk.jsonl
```

Therefore a fresh installation did not pass. This failure is missing cached metadata for the workspace dependency graph, not proof of a decimal.js lockfile mismatch. No supply-chain policy was disabled. The check used the available Node 26.13.1/pnpm 12.23.0 environment, which warned that the project expects Node >=20 and <23. A fresh installation using the intended Node 22 toolchain and complete registry/cache access still needs verification. An online clean installation was not verified. Stage 2's cached decimal.js linkage remains the local verification dependency.

## Files changed in Stage 3

Tracked files changed in this stage:

- `packages/form-builder/src/calculation-builder.tsx`: mode wrapper, scoped legacy inputs and shared-engine legacy sample testing.
- `packages/form-builder/src/form-builder.tsx`: complete schema supplied to the inspector and versioned reference rename integration.
- `packages/form-builder/src/styles.css`: compact blue inspector controls and responsive layout.
- `packages/form-builder/src/validation-diagnostics.ts`: versioned formulas delegated to the engine instead of the legacy parser.

New files in this stage:

- `packages/form-builder/src/advanced-calculation-editor.tsx`
- `packages/form-builder/src/calculation-authoring.ts`
- `packages/form-builder/src/__tests__/calculation-ux.test.tsx`
- `packages/form-builder/tests/calculation-evidence.tsx`
- `packages/form-builder/tests/calculation-evidence.cjs`
- This report and the screenshot evidence under `stage3-qa/`.

All uncommitted Stage 2 changes, its reports/notices, PLATFORM_OVERVIEW.md and both standalone HTML files were preserved. This stage adds no package dependency, schema migration, Supabase integration or permission change.

## Remaining limits and next gate

- Stage 4 JS/TS compilation/execution, reusable formula-version storage and isolated runtime provisioning remain unimplemented. There is no working Code mode.
- Payroll, statutory rules, payslips and employee contracts remain outside this stage.
- Financial rounding policy requires business approval; the screenshot/test policies are explicitly synthetic.
- Publication and Preview environment readiness still require the separate approved deployment checks. No deployment was attempted.
- Testing runs the complete form's calculations, so unrelated invalid calculations may prevent a selected result from succeeding. Empty decimal inputs are deliberately treated as missing rather than silently filled with zero.
- Full form arrangement on phones retains the existing Preview guidance workflow. Calculation controls themselves have responsive layout and browser evidence at narrow widths.

Stop after Stage 3. Wait for approval before Stage 4 and before any commit, push, merge or deployment.


## Exact Git state at Stage 3 completion

Branch: `feat/form-builder-ux-redesign`. HEAD: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`. Nothing staged. The status includes preserved Stage 2 work and existing untracked files.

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
?? docs/form-builder/stage3-qa/
?? packages/form-builder/src/__tests__/calculation-ux.test.tsx
?? packages/form-builder/src/advanced-calculation-editor.tsx
?? packages/form-builder/src/calculation-authoring.ts
?? packages/form-builder/tests/calculation-evidence.cjs
?? packages/form-builder/tests/calculation-evidence.tsx
?? packages/form-engine/src/__tests__/advanced-calculations.test.ts
?? packages/form-engine/src/rules/advanced-expression.ts
?? packages/form-engine/src/rules/schema-calculations.ts
?? packages/form-engine/src/schema/calculation-contracts.ts
```
