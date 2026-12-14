# Calculation defects V-01 and V-02: fixes and verification

Date: December 10, 2026. Scope: these two ordering defects only. No commit, push, merge, deployment or hosted-data change.

**Result: V-01 and V-02 pass their regression tests. All 266 tests selected in report 15 still pass, together with 16 new regression tests: 282 passed, zero failed across 15 files. Four typechecks pass under Node 22.24.0.** This is local test evidence, not a new production-readiness certification.

## Baseline and affected callers

Branch and HEAD were inspected before edits and reconfirmed afterward:

- Branch: `feat/form-builder-ux-redesign`.
- HEAD: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`.
- Nothing staged. There were 49 pre-existing modified/untracked files when expanding untracked directories into individual files.
- Read report 15, repository engineering instructions/product contracts, the exact source and existing tests. Captured a 49-file SHA-256 baseline in temporary storage before editing.

`FormRenderer` is shared by Builder draft Preview, published Preview, the application form Preview page, public runtime forms, development examples and submission detail rendering. They receive the fix through the existing component; no caller-specific arithmetic or page implementation was added. Builder sample `testCalculation` remains a direct shared-engine calculation test, not a rule-execution simulator.

`prepareAndValidateSubmission` is the common preparation path for public submissions, authenticated submissions and historical-version resubmissions. Its tenant/membership/form-version guards, detail-row handling, workflow, repository and audit callers were inspected. Those authorization/persistence boundaries were not changed. There is no migration or new dependency.

## Original behavior and failing regressions

### V-01: calculated output used inputs from before setValue

Renderer calculated from raw values, evaluated rules, then overlaid input changes without recalculating. A displayed amount of `3` could retain a total of `2.00` computed from the previous amount `1`; the server correctly recomputed `6.00` from the displayed payload. Cascading input rules and calculated-condition rules also observed intermediate states.

Before changing implementation, seven Renderer regressions were executed. Six failed and one existing protection passed. The direct V-01 failure was `expected '2.00' to be '6.00'`. Cascades, controlled input changes, clearing after a rule introduced division by zero and oscillating feedback all reproduced ordering problems.

### V-02: conditional requirements ran without authoritative calculated values

SubmissionService sanitized out client calculated values, then evaluated required/hidden rules before recomputing them. A rule requiring a note when computed total exceeds 10 missed a payload whose real total was `20.00`; a forged total `0` did not overwrite server arithmetic, but the requirement was checked too early. The inverse case prematurely rejected a statically required note that should have been hidden by a computed condition.

Before changing implementation, the focused V-02 group had two failures, three passes and 33 unrelated tests skipped by the name filter. The failing required-note test actually returned a successful local mock submission instead of rejecting; the calculated-hide test rejected instead of accepting. No hosted data was involved.

## Implementation

### Renderer: settle rules and calculations into one effective state

Added a pure Renderer preparation helper, `src/calculation-state.ts`, which delegates all arithmetic and calculation dependencies to the existing `evaluateSchemaCalculations` function:

1. Copy form inputs and remove supplied calculated field/ID values from rule input preparation.
2. Apply matching input-only `setValue` effects before the first calculation. Rules conditioned on calculated fields wait for authoritative recomputation.
3. Calculate the existing complete form/row graph, then evaluate the existing rules against those results.
4. If effective input values changed, repeat with that input state. Return only when applying the rules no longer changes the effective inputs.

Each rule pass retains the existing snapshot-based evaluation and configured order: later matching rules override earlier effects; disabled rules are ignored. Effects are reconstructed from raw inputs on each pass so a no-longer-matching rule does not leave an invented sticky value. Existing input ID aliases are synchronized when the rule changes their canonical key, so a downstream ID reference sees the changed input. Rules still cannot write calculated outputs. There is no new per-row `setValue` feature; form input changes feed the existing independent row calculations and aggregates.

The helper detects repeated effective input states. It also stops after at most **N + 1 calculation passes**, where N is the number of distinct form input targets of enabled `setValue` rules. This is a bounded stabilization check, not an arbitrary unconditional second calculation. Acyclic target chains propagate through this bound; cyclic/complex feedback that does not settle within it is rejected with `UNSTABLE_RULE_CALCULATION`. All calculated form and grid outputs are cleared to null, and the existing error/submission gate blocks success. No partial result is accepted while feedback is unresolved.

Preparation never calls React state setters or host callbacks. Unchanged inputs and a simple input-only rule calculate once. A stable raw-field memo prevents validation/message-only renders from repeating calculation work. Cascades recalculate only when their effective input state changes; each pass still uses the existing complete engine graph rather than introducing a second calculator or an incremental arithmetic implementation.

### Server: input validation, authoritative calculation, conditional validation

SubmissionService now performs these phases before any persistence:

1. Sanitize raw fields as before, excluding client calculated keys/IDs and unknown fields; sanitize/validate Details rows with the existing rules.
2. Validate supplied noncalculated input types/bounds without prematurely enforcing conditional/static requirements or computed visibility.
3. Recompute all calculated form/row values using the existing shared engine. Reject any calculation error immediately.
4. Evaluate conditional visibility/requirements against the authoritative results and reject missing required fields. Hidden fields remain exempt from required-field checks.
5. Return validated, server-recomputed values to the unchanged persistence/workflow/audit path.

Provided input types/bounds are checked in the initial phase even if a later conditional rule hides that field; hiding does not grant an exemption for malformed submitted input. Required-field enforcement waits for calculated visibility. This follows the requested raw-input validation order without weakening validation.

No tax/rounding policy, expression grammar, decimal implementation, published schema, permission, form-version selection, audit operation or database contract was changed.

## Exact files changed in this task

| File | Change |
| --- | --- |
| `packages/form-renderer/src/form-renderer.tsx` | Replace calculate-then-overlay preparation with the pure settled state; memoize raw fields. |
| `packages/form-renderer/src/calculation-state.ts` | New bounded rule/calculation preparation helper, including stale-output clearing and alias synchronization. |
| `packages/form-renderer/src/__tests__/calculation-ordering.test.tsx` | New 10-test regression group. |
| `apps/web/src/lib/services/submission-service.ts` | Separate raw-input checking from post-calculation conditional validation. |
| `apps/web/src/lib/services/__tests__/submission-service.test.ts` | Add six V-02 regression tests; retain pre-existing tests. |
| `docs/form-builder/16-CALCULATION-DEFECT-FIXES.md` | This report. |

Only three pre-existing files were edited, using localized changes. The helper, Renderer test file and this report are new. No Form Engine, Builder, branding, Visitor form, package manifest, lockfile or prior report was edited in this task.

## Regression coverage added

Renderer's 10 tests cover:

- V-01 displayed amount/total and Preview callback agree; no render-time `onChange` update.
- Reversed cascades, later-rule priority and disabled rules.
- Calculated-condition cascades followed by a conditional required-field check.
- Controlled input changes when a rule stops matching.
- Rule-introduced zero division clears stale output and blocks Preview success.
- Oscillating rule/calculation feedback is rejected instead of looping or exposing partial output.
- Calculated outputs cannot be changed by `setValue`.
- Independent grid calculations/aggregate use effective form inputs; feedback failure clears both row outputs and the aggregate.
- One engine call for unchanged inputs/simple input-only rules; validation-only React renders do not repeat it.
- Canonical key/ID alias consistency for cascading rules.

Server's six tests cover:

- Missing required note rejected using the recomputed result despite tampered calculated key and ID values; no new mock record.
- Valid note permits persistence of authoritative `20.00` instead of supplied `0`.
- Forged high result cannot create a spurious requirement when the real total is `4.00`.
- Computed hiding of a statically required field is respected.
- Calculation failure and invalid raw numeric type reject without new records.
- Authenticated submission and historical resubmission enforce the same requirement; failed resubmission preserves the returned record's status/data.

While checking cascades, an additional focused test exposed stale supplied input ID aliases. It failed before the helper synchronized those aliases, then passed in the final Renderer run. The memoization assertion passed. The fix stayed inside V-01 input preparation.

## Exact commands, toolchain and results

PowerShell setup, used throughout this task:

```powershell
$node22 = Join-Path $env:TEMP 'field-calculation-verification-node22\node.exe'
& $node22 --version
# v22.24.0
pnpm --version
# 12.23.0
```

Default system Node remains `26.13.1`; it was not used to claim these passes. The supported portable Node 22 runtime was already available. Existing dependencies were used unchanged. Vitest reported `2.1.9`. Vite's existing CJS API deprecation warning remains. Vite configuration loading used permitted filesystem access, not disabled package/security policies. Tests used one worker and synthetic local fixtures.

### Pre-fix focused reproduction

Working directory `packages/form-renderer`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/calculation-ordering.test.tsx --maxWorkers=1 --minWorkers=1
```

Before implementation: 6 failed, 1 passed; exit 1. Later coverage additions bring this file to 10 tests.

Working directory `apps/web`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/lib/services/__tests__/submission-service.test.ts -t 'V-02' --maxWorkers=1 --minWorkers=1
```

Before implementation: 2 failed, 3 passed, 33 filtered out; exit 1. After the initial fix: 5 passed, 33 filtered out; exit 0. The authenticated/resubmission case was then added and passed in the full final suite. These filtered runs do not substitute for the complete results below.

### Final Form Engine

Working directory `packages/form-engine`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/advanced-calculations.test.ts src/__tests__/calculation-evaluator.test.ts src/__tests__/formula-evaluator.test.ts src/__tests__/rules-validation.test.ts src/__tests__/validation.test.ts src/__tests__/hardening.test.ts --maxWorkers=1 --minWorkers=1
```

**PASS:** 122 passed, zero failed, 6 files; exit 0; duration 5.64 seconds.

### Final Form Renderer

Working directory `packages/form-renderer`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/calculation-ordering.test.tsx src/__tests__/renderer-rules.test.tsx src/__tests__/renderer.test.tsx --maxWorkers=1 --minWorkers=1
```

**PASS:** 43 passed, zero failed, 3 files; exit 0; duration 11.39 seconds. Includes all 33 previous Renderer tests and all 10 new regressions. This is the final run after alias synchronization.

### Final Form Builder

Working directory `packages/form-builder`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/__tests__/calculation-ux.test.tsx src/__tests__/dropdown-formula-lookup.test.tsx src/__tests__/ux-redesign.test.tsx src/__tests__/builder.test.tsx --maxWorkers=1 --minWorkers=1
```

**PASS:** 42 passed, zero failed, 4 files; exit 0; duration 20.40 seconds. Reconfirmed after the final Renderer correction.

### Final SubmissionService and FormService

Working directory `apps/web`:

```powershell
& $node22 node_modules/vitest/vitest.mjs run src/lib/services/__tests__/submission-service.test.ts src/lib/services/__tests__/form-service.test.ts --maxWorkers=1 --minWorkers=1
```

**PASS:** 75 passed, zero failed, 2 files; exit 0; duration 4.42 seconds. SubmissionService: 39 tests (33 existing + 6 new). FormService: 36 existing tests. No tests skipped in the final selected suites.

### Typechecks

Repository root, sequential commands under the same Node 22 executable:

```powershell
& $node22 node_modules/typescript/bin/tsc --project packages/form-engine/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-renderer/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project packages/form-builder/tsconfig.json --noEmit --incremental false
& $node22 node_modules/typescript/bin/tsc --project apps/web/tsconfig.json --noEmit --incremental false
```

**PASS:** all four exited 0, no type errors. No emitted declarations or incremental cache updates were required. `git diff --check` passed; Git still warns about the pre-existing lockfile's LF/CRLF handling, whose bytes were preserved.

## Remaining limitations and scope

- Stabilization is bounded and conservative, not an exhaustive search for a fixed point. Feedback that repeats or does not settle within the schema-derived bound must be corrected by the form author. It is not silently accepted.
- The helper recomputes the complete existing calculation graph when effective inputs change; incremental per-node caching is outside this fix.
- Builder sample testing remains an arithmetic/dependency test on supplied sample inputs. Renderer Preview is the place to exercise input-changing rules. SubmissionService continues to validate/recompute the submitted effective inputs; it does not add a new server `setValue` authoring/runtime feature.
- Existing rule comparison/coercion behavior and legacy Number arithmetic remain unchanged. Financial/business rounding decisions remain unapproved; regression policies are synthetic.
- No new browser session, production build, full unrelated workspace suite, fresh dependency installation, hosted E2E/database/RLS test or deployment was run. Component tests exercise the actual Renderer, and service tests use mocks; these limits are not presented as production proof.
- No custom JS/TS execution, sandbox provisioning, payroll, payslips, contracts, expense module, UI redesign or migration. Blue branding and the user's Visitor Registration Form remain untouched.

## Preservation and complete final Git status

The full initial 49-file baseline was retained for this task. Final SHA-256 comparison confirms **46 files byte-identical**, with only the three authorized existing files changed: SubmissionService, its test file and FormRenderer. No pre-existing file was removed. The prior Stage 2/3/4A/4B files, report 15, screenshots, package manifests and lockfile retained their bytes. The three edited files received localized changes; the existing regression tests remain in place and pass. All pre-existing uncommitted work was preserved.

Nothing is staged; branch and HEAD remain as recorded above. `git diff --check` passed. Existing dirty entries include work from earlier stages and must not be mistaken for this task's six-file change list.

Exact final `git status --short --untracked-files=all`:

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
?? docs/form-builder/16-CALCULATION-DEFECT-FIXES.md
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
?? packages/form-renderer/src/__tests__/calculation-ordering.test.tsx
?? packages/form-renderer/src/calculation-state.ts
?? tools/stage4b-feasibility/feasibility.test.mjs
?? tools/stage4b-feasibility/preflight.mjs
?? tools/stage4b-feasibility/result-binding.mjs
```

Stopped after these two fixes and their verification. Further implementation, commit, push, merge or deployment requires separate approval.
