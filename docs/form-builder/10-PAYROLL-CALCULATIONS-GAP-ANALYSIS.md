# Payroll, advanced calculations, and business documents: gap analysis

Date: December 7, 2026

Stage: repository assessment and proposed architecture. No runtime implementation or deployment in this stage.

## Baseline and change control

- Branch inspected: `feat/form-builder-ux-redesign`.
- HEAD inspected: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`.
- Tracked working tree was clean at the start of this assessment.
- Existing untracked files preserved: `PLATFORM_OVERVIEW.md`, `Field Workforce & Operations Management Platform.html`, and `Field Workforce & Operations Management Platform (1).html`.
- Request: the supplied master implementation prompt expanding calculations, payroll, payslips, and employee contracts.
- Do not create, seed, modify, or publish the user's hosted Visitor Registration Form. Use isolated synthetic forms for later tests and demonstrations.
- Commit, push, merge, and deployment require fresh explicit approval under this prompt. Earlier production authorizations do not apply to this work.

This assessment uses current source as evidence. Earlier phase READMEs and HANDOFF.md describe historical snapshots and cannot establish current completion. No live tenant records or credentials were accessed.

## Requirement classification

| Area | Classification | Current evidence and remaining work |
| --- | --- | --- |
| Shared platform | Already implemented in source | Next.js application shell, Supabase sessions, organizations, memberships, administration, invitations, tenant checks and audit infrastructure. Reuse these boundaries. |
| Builder structure | Already implemented; requires verification | Header, sections, configurable tabs, ten field types, ordering, layout widths, field properties and draft save exist. Focused regression and responsive usability checks remain. |
| Publishing and history | Already implemented | Draft/published lifecycle, immutable published schemas, historical submission version references, import/export and version UI exist. Preserve these behaviors. |
| Basic arithmetic | Already implemented; requires financial extension | Operators and predefined sum/min/max/count, numeric field references, calculated-field dependencies, sample formula evaluation and parser errors exist. |
| Variables and advanced formulas | Requires extension | Field references exist; local variable declarations, reusable versioned expressions, comparisons, logical operators and nested conditional expressions do not exist in the formula grammar. Conditional form rules are separate from formula IF/ELSE. |
| Dependency handling | Requires extension | Topological ordering and cycle reporting exist. Direct self-references are skipped in dependency traversal; cyclic calculations can still proceed after errors are collected. Strict failure and dependency tracing need review. |
| Calculated grid columns | Requires extension | Schema/editor supports calculation configuration and renderer blocks direct editing. Calculations are merged into top-level fields rather than independently evaluated and stored per row. |
| Financial accuracy | Requires new decimal execution policy | Current evaluator uses Number arithmetic and final rounding with Math.round/Number.EPSILON. This is not a decimal arithmetic guarantee. Missing/invalid operands may be filtered out or treated as zero. |
| Calculation failure behavior | Requires extension | Submission service collects calculation values but does not reject calcResult.errors. Renderer skips null results when merging, which can leave stale supplied values. Financial failures must block submission/finalization and clear obsolete results. |
| Custom JS/TS | Requires new implementation and runtime decision | No isolated execution provider, compilation pipeline, permission model, editor or execution ledger exists. Do not use eval, Function, browser execution, or a VM in the application process as the security boundary. |
| Data sources/lookups | Already implemented; requires integration verification | Tenant data-source CRUD, member roster lookup, runtime providers, validation methods and API lookup safeguards exist. Verify validation is invoked in every submission path, including public routes. External hostname checks do not claim DNS rebinding protection. |
| Employees | Requires domain decision and implementation | Platform users and memberships exist. No authoritative employee/payroll profile module was found. Membership alone is not an employment record or a salary source. |
| Approval workflow | Already implemented; requires payroll integration | Approval services, task queue, decisions, return/resubmit, database RPCs and history exist. Add payroll finalization gates without creating a separate approval engine. |
| Payroll | Requires new business module and configured form | No payroll-run, employee payroll-result, statutory rule-set or correction lifecycle exists. Generic submissions alone do not provide these guarantees. |
| Payslips | Requires new implementation | No payslip generator, PDF service, result-to-document link or employee-specific access path found. |
| Employee contracts | Requires new implementation | No employment-contract template/version or document-generation service found. lib/forms/contracts.ts defines application contracts; it is not employee contract generation. |
| Files and documents | Requires extension | Storage interface and Supabase adapter exist. Complete authorized upload/download, metadata, generated document persistence and employee ownership enforcement are needed. |
| Expense example | Requires configured demonstration | Reuse generic fields, validation, calculations and approvals. Receipt configuration is available; durable receipt upload must be verified before claiming a complete flow. |
| Preview deployment | Requires environment verification and approval | No checked-in Vercel project configuration/link was found in the inspected app/root. Dashboard environment scopes and development Supabase binding are not verified. No deployment attempted. |

## Source anchors

- `packages/form-engine/src/schema/fields.ts`: CalculationConfig currently holds operation, operands, source, formula and precision.
- `packages/form-engine/src/rules/formula-evaluator.ts`: number literals, field identifiers, unary signs, arithmetic and parentheses; Number-based evaluation.
- `packages/form-engine/src/rules/calculation-evaluator.ts`: dependency ordering, aggregation and error collection.
- `packages/form-builder/src/calculation-builder.tsx`: operation/formula editing, missing references and sample values.
- `packages/form-renderer/src/form-renderer.tsx`: shared Preview/Runtime calculations and rule application.
- `apps/web/src/lib/services/submission-service.ts`: validation, detail-row persistence and server calculation recomputation.
- `apps/web/src/lib/services/data-source-service.ts`: organization access, lookup resolution and value validation.
- `apps/web/src/lib/services/server-form-service.ts`: session identity and repository/service composition.
- `apps/web/src/lib/services/approval-service.ts` and Supabase migrations: approval execution and decisions.
- `apps/web/src/lib/storage/`: storage abstraction and provider adapter.

## Scope conflicts requiring decisions

1. The new prompt explicitly expands the old MVP exclusions to include controlled JS/TS and reusable business document templates. Keep the existing prohibition on executing code directly from schema in the browser or unrestricted server; introduce a separate approved runtime boundary.
2. The prompt requests green/white styling and a dark-green shell. The recent explicit palette request produced blue branding at this HEAD. Confirm whether to restore green before any theme edit; layout and usability improvements can proceed independently.
3. Employee identity must be defined before payslip ownership. Propose a tenant employee record with an optional validated link to an existing platform user, rather than duplicating authentication users. Decide how employees without platform accounts receive documents.
4. Decide sandbox provider, region, operational cost and resource policy before enabling JS/TS. No dependency or paid service is approved by this assessment.
5. Nigerian statutory rules require current primary-source research, effective dates and reviewed examples before implementation. No tax rates or pension rates are proposed here. Decide supported payroll periods, annualization, currency, rounding and correction policy with the business owner.

## Proposed generic calculation architecture

Retain Builder -> Schema -> Renderer -> Submission -> Record/List/Workflow. Keep the domain engine independent of Supabase. Introduce an explicit calculation language/version discriminator while retaining legacy formulas with their original semantics. Do not silently reinterpret historical schemas.

### Level 1: existing operations

Preserve basic operation configuration and backward compatibility. New financial calculations use decimal values, explicit precision and a named rounding mode. Legacy Number evaluation remains identifiable for old versions until an explicit migration is approved.

### Level 2: advanced expressions

Extend the parsed expression language with typed comparisons, AND/OR/NOT and lazy IF branches. Add named local expressions and reusable immutable expression versions. Resolve dependencies across named expressions and fields before execution; reject self-reference, cycles, unknown references and type mismatches. Define field, row and aggregate scopes separately so the same grid column key cannot accidentally resolve to a top-level result.

Use decimal strings at financial API boundaries and a reviewed decimal implementation internally. Define currency scale, intermediate precision, rounding mode and rounding stage in the versioned calculation policy. Missing required numeric values, invalid types, division by zero and overflow produce structured errors, never a successful partial payroll. Preview and authoritative submission must share these semantics.

### Level 3: controlled JavaScript/TypeScript

Proposed flow:

```text
Authorized editor -> save/test/publish API -> calculation service
  -> immutable formula version + explicit input manifest
  -> isolated compile/execute provider -> validated JSON result
  -> application-owned execution record -> submission/payroll result
```

The server resolves all tenant, employee, rule-set and form references before execution. Send only approved plain data; never send credentials, database clients, session objects, storage keys or entire tenant datasets. The broker credential stays outside the sandbox. No network egress; no host filesystem or tenant state; a fresh disposable environment per execution; bounded CPU, wall time, memory, source size, output and logs. Enforce tenant quotas and cleanup after timeout. Treat outputs and logs as untrusted and sensitive.

Compile TypeScript using a pinned compiler and fixed configuration in isolation, with no customer imports, package installation or compiler plugins. Compilation is distinct from validation and successful execution. Retain source hash, compiled hash, language/compiler/runtime versions, input/output schemas, dependency manifest, permissions and publication metadata.

Proposed contract: calculate(input, context) returns a plain JSON object matching the published output schema. Financial inputs/outputs use decimal strings. A supplied decimal helper performs financial arithmetic; unrestricted JavaScript Number arithmetic does not become decimal-safe because it runs in a sandbox. Context contains approved constants and explicit effective-date information, not service handles. Reject NaN, Infinity, oversized/cyclic values, undeclared output keys and schema mismatches.

The editor should expose Basic, Advanced and Code modes progressively, with a variable browser, examples, syntax diagnostics, highlighted code, sample inputs and expected/actual results. Code tests use synthetic values by default and the same isolated provider as submission execution. Code cannot be published or run when the provider is unavailable. Editing, testing, publishing and executing require explicit server-side permissions and sanitized audit events.

### Runtime investigation

Vercel Sandbox is a candidate because deployment already uses Vercel; evaluate it as a separate remote execution provider, not an ordinary Vercel Function. Provider acceptance must demonstrate deny-all networking, bounded resources, disposal, clean filesystem/environment and no cross-run state. Vercel documents its sandbox offering here: [Sandbox overview](https://vercel.com/docs/sandbox). This is a candidate, not an installed or verified integration.

Do not select Node vm as the isolation boundary: Node explicitly states that it is not a security mechanism for untrusted code ([Node vm documentation](https://nodejs.org/api/vm.html)). An isolate library inside the application process is also insufficient on its own; review current security advisories before considering an additional inner runtime ([isolated-vm security](https://github.com/laverdet/isolated-vm/security)).

### Persistence and traceability

Proposed tenant-scoped entities: reusable calculation definitions, immutable calculation versions, and execution records. Execution records capture form/version or business record reference, input snapshot/hash, formula/compiler/runtime/rule-set versions, output, structured errors, actor and timestamp. Control retention and access to raw inputs; do not copy salary/bank data into general audit logs. Test executions and committed business executions must be distinguishable.

## Business demonstrations using the generic engine

### Payroll

Add a separate payroll application service and domain tables referencing the configured form, employee and approved result. Earnings, deductions and calculation references remain configuration; statutory rules live in immutable, effective-dated rule-set versions outside form schemas. Pin rule versions and employee salary snapshots for each run. Never resolve historical payroll against today's rates or salary.

Arrange the configured form into Employee/Period, Earnings, Deductions, Calculation Review and supporting tabs. Show gross, total deductions and net pay together in a read-only summary. Minimize and restrict bank/payment information. Use tenant employee/department lookups backed by authoritative records.

Lifecycle: prepare -> validate -> calculate -> review -> submit -> approval -> controlled finalization -> generate payslips. Editing inputs invalidates the calculation and any approval tied to the old result. Final results are immutable; corrections create linked adjustments/revisions with a reason and approval. Payslip generation does not mean salary has been paid. Payment execution remains outside this demonstration.

### Payslips and contracts

Build generic versioned document definitions with an allowlisted placeholder model, escaped content, preview and PDF generation. No executable template scripts, arbitrary HTML or unbounded remote asset loading. Produce payslips only from approved/finalized payroll snapshots. Bind employee contracts to approved employee/terms snapshots and a specific template version. Store generated binaries through private platform storage with relational metadata and source/version provenance.

All preview, generation and download endpoints must resolve tenant and employee ownership from the server. Employee A must be denied Employee B's document even in the same organization; administrators require an explicit payroll/HR permission, not merely a known document ID. Signed URLs are short-lived and issued only after authorization. Contract signing/e-signature is not part of PDF generation.

### Expense form

Create a separate synthetic expense configuration using employee, date, category, description, amount, project/site and receipt fields. Include total calculations and the existing approval path. Verify durable receipt upload/download and authorization before describing the example as complete. It must remain straightforward to build without opening the advanced code editor.

## Suggested delivery stages and acceptance gates

These are priorities for the week, not a promise that all infrastructure-dependent features fit within it.

| Stage | Deliverable | Gate before moving forward |
| --- | --- | --- |
| 1, this report | Gap analysis and architecture proposal | Review decisions above; no code execution changes yet. |
| 2 | Generic decimal calculation contracts, advanced expression grammar and row scope | Focused tests for precision/rounding, missing values, nested lazy conditions, references, cycles and legacy compatibility; server rejects invalid results. |
| 3 | Builder calculation UX and shared renderer integration | Sample test results match server, draft reload preserves configuration, publish diagnoses broken references; focused responsive/accessibility review. |
| 4 | Versioned reusable formulas and isolated JS/TS provider | Tenant permissions, compile errors, infinite loop, memory exhaustion, filesystem/network/secret attempts, malformed outputs and cleanup tests pass. No working provider means Code mode stays unavailable. |
| 5 | Employee links, effective-dated rule sets and payroll form/results | Primary-source statutory research and reviewed fixtures; complete gross/deductions/net reconciliation, approval and immutable correction behavior. |
| 6 | Generic PDF generation, payslips and contract example | Provenance/version checks, PDF rendering, private storage and same-tenant employee access denials. |
| 7 | Simple expense example and Preview acceptance | End-to-end expense/receipt/approval flow and existing form/auth regressions verified. |

Stop at each major stage for a factual progress report. Obtain explicit approval before commits, pushes, merges or deployments. If runtime provisioning or statutory review is delayed, report those deliverables as pending rather than substituting an unsafe execution path or invented tax rules.

Not included in this week's proposed demonstration: salary payment/bank integrations, statutory filing/remittance, e-signatures, native mobile/offline operation, a complete HR product, template marketplace or full PDF designer.

## Verification and deployment status

- Performed: source inspection, Git branch/HEAD/status checks, read-only documentation research for runtime candidates.
- Tests executed in this assessment: none. No runtime code changed; previous session results are not new verification.
- Builds/local servers/browser sessions started: none.
- No Vercel settings, Preview environment variables or development Supabase project have been verified. Local .env files are not evidence of Preview configuration.
- Before Preview approval: verify the intended Vercel project and Preview branch, environment-specific Supabase URL/key/secret binding, migration status and isolated execution credentials without printing values. Fail closed if the development project cannot be distinguished from Production. Protect synthetic payroll data and avoid production employee data.
- Deployment readiness: assessment only; advanced calculations/payroll/documents are not ready for Preview deployment yet.
- Modified tracked files in this stage: none.
- Newly created file: this gap analysis.
- Existing untracked files and hosted Visitor configuration: preserved.
