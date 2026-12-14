# Stage 4A: isolated JavaScript/TypeScript formula runtime

**Date:** December 9, 2026. **Status:** architecture conditionally accepted; synthetic-only Stage 4B feasibility approved. No runtime implemented.

The owner's review approves feasibility work only. Customer-facing execution, production activation, Code editor, formula tables and payroll remain unapproved. Technical budgets remain hypotheses pending measurement. See [Stage 4B feasibility evidence](14-STAGE4B-FEASIBILITY.md) for actual checks and blockers.

This document proposes Stage 4B work. Proposed entities, limits, permission keys, service contracts and diagrams below do not describe installed capabilities. No provider account, configuration, security boundary, latency or price was tested against this application's environment.

## 1. Executive recommendation

Use a **remote execution broker with a disposable Vercel Sandbox microVM per attempt**, containing a restricted QuickJS WebAssembly runtime for customer JavaScript. Compile TypeScript in a separate disposable compilation environment using a pinned compiler and fixed configuration. Keep both environments outside the Next.js application process. Customer code receives approved data and bounded decimal capabilities, with no Node APIs, credentials, network or filesystem capabilities.

This combines an infrastructure boundary with a deliberately small language capability surface. Vercel documents a dedicated Firecracker microVM/kernel per sandbox, while also acknowledging shared-hardware side-channel limitations. That is a provider claim, not proof of our eventual configuration. [Vercel security model](https://vercel.com/docs/sandbox/concepts/security)

The recommendation is conditional: **Stage 4B must prove deny-all networking, execution budgets, termination, clean lifecycle, output validation and decimal compatibility before enabling code formulas.** If the provider cannot meet a mandatory control, keep execution unavailable. Do not fall back to browser execution or an application-process VM.

Fallback: operate the same broker and inner runner on dedicated, separately administered Linux/KVM hosts with Firecracker microVMs. This gives direct control of resource and network enforcement, but adds patching, scheduling, capacity, incident response and isolation maintenance. Firecracker is an infrastructure component, not a complete formula service. [Firecracker](https://firecracker-microvm.github.io/), [production host guidance](https://github.com/firecracker-microvm/firecracker/blob/main/docs/prod-host-setup.md)

Use existing Stage 2 expressions for formulas that fit them. Full browser/Node compatibility, customer package installation, network-enabled formulas, dynamic code loading and payments are outside the proposed first code-runtime release. No payroll-specific behavior belongs in the generic engine.

### Repository facts verified for this design

Reports 10, 11 and 12 were reviewed against these source boundaries:

| Source | Actual current behavior | Design consequence |
| --- | --- | --- |
| `packages/form-engine/src/schema/calculation-contracts.ts` | Reserved JS/TS contract has version 2, formulaVersionId, inputRefs, outputSchemaVersion and decimal policy | Extend through an explicit compatible contract; do not treat the reserved type as an implemented runtime. |
| `rules/schema-calculations.ts` | Synchronous schema evaluator; calculationReferences rejects non-expression execution; graph orders form/row/aggregate nodes; errors clear derived values | Remote execution needs a new asynchronous orchestrator, not a Promise forced into this synchronous API. |
| `rules/advanced-expression.ts` | Decimal.js clone uses explicit working precision and rounding; each-operation scale-rounding differs from field-result rounding | The future decimal bridge must match these semantics and fixtures, not merely use the same library name. |
| `form-builder/src/calculation-builder.tsx`, `advanced-calculation-editor.tsx`, `calculation-authoring.ts` | Basic/Advanced editing and local shared-engine sample testing; no working Code mode | Code testing must use an authorized server path; existing expression tests remain local. |
| `form-renderer/src/form-renderer.tsx` | Synchronous local evaluation, error display and clearing | Renderer will need an injected async provider and pending/revision state for code nodes; no provider SDK belongs here. |
| `apps/web/src/lib/services/submission-service.ts` | Synchronous prepare/validate step recomputes before persistence and throws on errors | Await authoritative execution before writes and approvals; retain validation and rejection behavior. |
| `services/server-form-service.ts` | Identity comes from session; services receive repositories | Resolve formula access here through services, never browser user/organization IDs. |
| `lib/permissions/permissions.ts` | Current role permissions contain form/data-source/submission/approval actions, no formula actions | New formula permission keys require explicit policy and tests, not assumed admin inheritance. |
| `AuditLogWriter` and `supabase-server-audit-writer.ts` | Server audit interface and privileged Supabase adapter validate actors and sanitize metadata | Broker cannot write arbitrary audit events as a caller; the application owns attribution and persistence. |

Stage 1's green-palette question was superseded by the user's explicit blue-branding instruction. This stage proposes no visual changes.

## 2. Technology comparison

Latency, throughput and cost assessments below are architectural expectations to benchmark, not measured service guarantees. Measure cold creation, artifact transfer, compilation, execution and teardown separately, including p50/p95/p99 on the approved region and plan.

| Option | Isolation and JS/TS path | Resources, network and files | Performance, operations, cost and hosting fit | Decision |
| --- | --- | --- | --- | --- |
| Managed Vercel Sandbox microVM + restricted inner JS runtime | Infrastructure VM boundary plus QuickJS/Wasm capability boundary; TS compiled separately | Provider bounds outer resources; inner heap/interrupt limits and guest process limits add tighter formula budgets; explicitly deny egress, expose no ports, mount no tenant storage | Remote calls work from Next.js/Vercel. Creation/transfer can dominate short formulas; do not promise per-keystroke execution. Provider metering and regional availability require review | Primary, subject to acceptance gates |
| Self-managed Firecracker + same inner runner | Separate kernel per attempt, with host jailer/hardening; JS/TS pipeline remains portable | Operator must implement host firewall, cgroups, watchdog, read-only images, no mounts/host credentials and disposal | Requires Linux/KVM hosts and a broker outside Vercel Functions. More operational burden and idle capacity, but configurable limits and residency | Fallback if managed controls, region or economics fail |
| Hardened containers using gVisor + restricted runner | Userspace kernel reduces direct host-kernel exposure; less isolation diversity than a microVM | Needs namespaces, seccomp, cgroups, rootless execution, deny-all host networking and no host mounts | Often easier container deployment; syscall compatibility and overhead must be measured. Requires external hosting; Docker alone is insufficient | Credible alternative requiring separate approval, not automatic fallback. [gVisor](https://gvisor.dev/docs/) |
| Wasmtime-hosted JS interpreter with no ambient WASI capabilities | Wasm isolates memory and exposes I/O only through imports. Requires an actual JS interpreter compiled for the chosen host; TS still needs transformation | Host must deny filesystem/socket imports, limit linear memory, meter fuel and impose outer process deadlines | Potentially lower repeated startup; embedding, interpreter ABI, compiler integration and patching are substantial. A QuickJS Emscripten build is not automatically a Wasmtime/WASI binary | Evaluate later as an inner-runner alternative; do not put it in the Next process. [Wasmtime security](https://docs.wasmtime.dev/security.html), [interruption](https://docs.wasmtime.dev/examples-interrupting-wasm.html) |
| QuickJS/Wasm alone in a shared application process | Useful capability isolation and JS heap/stack/interrupt APIs, but shares host process fate; host bridges are sensitive | Limits do not cover every host allocation, compiler operation or application process | Small script execution may be efficient; a host/embedding bug or OOM can still affect the app | Accept only inside the disposable remote environment. [QuickJS embedding APIs](https://github.com/justjake/quickjs-emscripten) |
| Node vm, worker threads, iframe or ordinary child process on the application host | Context/process separation is insufficient to meet the full boundary requirements; threads also share process resources | A timeout, worker or filtered globals alone does not remove ambient credentials, host I/O or all escape paths | Easy integration is outweighed by application compromise risk | Reject as the security boundary. Node explicitly warns against vm for untrusted code. [Node vm](https://nodejs.org/api/vm.html) |

An unrelated serverless function running arbitrary Node code with default internet access also fails this design. A dedicated sandbox service is acceptable only if its concrete isolation, ingress/egress, resource and data-retention controls pass the same tests.

## 3. Selected runtime architecture and enforcement

```mermaid
flowchart LR
  U[Authorized user] --> A[Next.js API and application services]
  A --> P[Tenant authorization and immutable formula repositories]
  A --> O[Async calculation orchestrator]
  O --> E[Pure expression engine and dependency plan]
  O --> B[Remote broker control plane]
  B --> C[Disposable compile microVM<br/>No employee input]
  B --> R[Disposable execution microVM<br/>One attempt only]
  R --> Q[Restricted QuickJS/Wasm realm]
  Q --> D[Bounded decimal capability bridge]
  B --> V[Validate result and attempt binding]
  V --> A
  A --> S[Transactional result and audit persistence]
```

The app, broker and customer realm are separate trust boundaries. The broker may provision sandboxes and transfer artifacts through provider control APIs, but has no Supabase service-role key, user session, database handle or general tenant query capability. Next.js owns repositories and identity. The sandbox sees neither broker credentials nor application credentials. A compromised app/broker is a separate high-impact threat; VM isolation cannot repair an already-authorized disclosure by the control plane.

### Mandatory control map

| Requirement | Proposed technical enforcement | Acceptance evidence |
| --- | --- | --- |
| 1. No browser execution | Browser sends draft source/test data to an authenticated service; it receives diagnostics/results only. Source text is escaped, never inserted as executable markup | Instrumented browser/network tests demonstrate no eval, Function, dynamic script/import or customer Wasm in the browser |
| 2. No unrestricted Next.js execution | App handles schemas, manifests and bounded bytes only; compiler and untrusted JavaScript run remotely | Dependency/import checks and process tests; app worker survives malicious scripts |
| 3–4. Genuine isolation, not Node vm | Disposable microVM plus inner capability runtime; no customer Node entrypoint or shared application isolate | Provider environment tests, configuration evidence and security review |
| 5. Filesystem | QuickJS receives no file APIs, module loader, WASI preopened directories or shell/process capability. Trusted runner uses fixed paths and a read-only artifact image; any scratch is attempt-private, bounded and discarded | Read/write/path traversal/proc/guest-file probes fail; input/output files cannot be selected by customer paths |
| 6. Network | Create VM with explicit deny-all network policy before transferring any sensitive inputs; zero exposed ports and no mounts/private-network attachment. Inner runtime exposes no fetch, socket, DNS or networking bridges | Real DNS, IPv4/IPv6, metadata, localhost, private-address and control-plane probes; no egress observed |
| 7. Secrets and DB | Explicitly empty/minimal runner environment; no .env, repository clone, cloud credentials, instance identity or app SDK. Only allowlisted input data is serialized | Canary secrets remain inaccessible; absence verified in base image and provider-injected environment |
| 8. Tenant isolation | Resolve every formula/artifact/execution by composite tenant identity at the service and data layers; never reuse customer state or input caches | Cross-tenant formula, version, artifact, execution and result denial tests |
| 9. Time | Inner interrupt checks; guest process watchdog; broker deadline that terminates the VM; provider session expiry as final containment | Infinite JS loop, stuck compiler and unresponsive runner terminate; cancellation alone is not accepted as termination |
| 10. Memory/CPU | QuickJS heap/stack caps, bounded bridge allocations, guest process-tree resource limits, fixed outer vCPU/memory allocation, external VM lifetime cap | Measured heap, native buffer and process exhaustion tests; VM cannot outlive maximum budget |
| 11. Size/complexity | Byte limits before parsing/transfer; bounded JSON depth/keys/rows; compiler AST limits; dependency graph, bridge-call, stack and outstanding-attempt limits | Boundary and adversarial tests for every configured limit |
| 12. Contracts | Strict independently validated input/output schemas; no arbitrary schemas or remote schema references from caller; canonical decimal strings and explicit nullability | Property-based and negative contract tests on app and runner sides |
| 13. Failures | Typed terminal statuses; no accepted output on compiler/runtime/resource error; clear dependent values; retry only by application policy | Fault injection across compilation, execution, transport and commit |
| 14. Attempts/audit | Durable application-owned attempt record before dispatch; sanitized lifecycle audit; reconciler closes orphan attempts | Broker failure still leaves a trace; no successful business commit without required audit/result record |
| 15. Immutable versions | Published source/schema/policy/dependency/runtime manifest and artifact hashes cannot be updated in place | Database and service immutability tests plus tampered artifact rejection |
| 16. Authorization | Separate manage, test, publish, use and result-read decisions checked per operation; revalidate at dispatch and before business commit | Role revocation, tenant suspension, stale session and unauthorized execution tests |

Vercel's firewall defaults to unrestricted public outbound access; its explicit deny-all mode is documented to block outbound traffic including DNS. Therefore relying on defaults or installing packages before locking a data-bearing session is rejected. [Firewall documentation](https://vercel.com/docs/sandbox/concepts/firewall)

The inspected SDK documents VM memory scaling with vCPUs, configurable session timeout, stop/delete lifecycle operations, and persistence behavior. Configure nonpersistent attempts explicitly; do not rely on the current persistence default. A provider session timeout is not a millisecond CPU budget. [JavaScript SDK](https://vercel.com/docs/sandbox/sdk/javascript)

### Compilation and execution lifecycle

1. Author edits a draft through the application. Saving text does not execute module initializers or compiler plugins.
2. Validate authorization, source byte/AST limits, entrypoint signature and import restrictions. Dispatch compilation in an isolated VM with no business data. TypeScript typechecking/transformation uses an immutable compiler image, fixed virtual filesystem and fixed flags; no customer tsconfig, lib paths, plugins, triple-slash external references, npm install, decorators requiring code loading or arbitrary module resolution. JavaScript receives equivalent parse/contract validation. Typechecking is not a security boundary. [TypeScript compiler options](https://www.typescriptlang.org/docs/handbook/compiler-options.html)
3. Validate compiler output format and entrypoint without evaluating customer code in the app. Store bytes in a content-addressed tenant-authorized artifact, with source/compiler/runner/policy/schema/dependency hashes. Publishing pins a successful artifact and reviewed test vectors; it is not a claim of legal/business correctness.
4. For each test or business execution, authorize and reserve quota atomically, create an attempt record, resolve pinned inputs and dependencies in the app, and send a short-lived attempt-bound request to the broker.
5. Broker verifies the authenticated envelope, replay token, artifact digest, limits and tenant binding. Create a new VM from a trusted input-free image with deny-all networking, no ports, no persistent volumes, no attached credentials and explicit expiry. Transfer artifacts/data over provider control APIs. No user-supplied command or artifact URL is executed or fetched.
6. Trusted runner starts a fresh restricted JS realm, applies heap/stack/interrupt limits before evaluating any source, installs only the approved contract and decimal bridge, and invokes exactly one synchronous `calculate(input, context)` entrypoint returning the declared plain output object. The compiler accepts one root module and no imports; its approved root-module bootstrap is distinct from exposing a general module loader. All top-level initializers are untrusted and included in the execution budget. No filesystem/network/process capabilities are linked. Dispose the realm and its handles after the attempt.
7. Runner serializes only approved plain output values through a bounded serializer, not arbitrary user toJSON/getters/proxies in the application process. The broker collects bytes through the control plane. Untrusted stdout is not a trusted result envelope; the trusted runner/broker binds the output and metrics to the attempt.
8. Independently validate the response in the app, including current attempt status and revision. Commit the result/provenance/audit through a transaction with an idempotency key. Recheck tenant access, formula disablement and input/form revision; stale work cannot be committed.
9. Stop and delete the attempt environment on success or failure, with an out-of-band reaper for lost requests. Never snapshot inputs or executed guest state. Only immutable, data-free runner/compiler images may be reused. Verify provider retention and deletion semantics; deletion is not a promise of immediate physical erasure.

Do not expose provider management credentials through guest environment variables or credential injection. Do not reuse a compilation VM to process employee inputs. General ESM imports, dynamic imports, require, WebAssembly supplied by customers, eval/Function, timers, threads and asynchronous callbacks are outside the first supported code subset. Static rejection reduces attack surface, while runtime isolation must contain attempts that evade static checks. Loops and ordinary synchronous control flow are allowed within budgets.

### Additional mandatory gates from the architecture review

- Create every attempt with explicit `deny-all`, zero exposed ports, no persistent Drives or customer snapshots. Do not install packages or relax networking during an attempt. Ship reviewed dependencies in a data-free immutable runner image.
- Prove the trusted runner operates as a dedicated non-root user without sudo privileges, unnecessary Linux capabilities or customer shell access. Inspect effective UID/GID, groups, capability sets and privilege escalation controls. A provider default user with sudo access is not an acceptable runner identity. Verify absence of provider credentials without printing environment values. [Vercel security model](https://vercel.com/docs/sandbox/concepts/security)
- Do not use the module-level QuickJS convenience `evalCode()`/dump path as bounded serialization: the inspected implementation removes its configured memory limit before dumping. Use explicit runtime/context lifecycle, retain limits through output conversion and independently cap process RSS. Pin and inspect the eventual package build; the linked main branch is evidence of a concern, not a selected dependency. Probe costly native bridge operations and prove an external watchdog kills the process tree or VM. [QuickJS implementation](https://github.com/justjake/quickjs-emscripten/blob/main/packages/quickjs-emscripten-core/src/module.ts)
- Signed response integrity establishes service attribution and attempt binding, not mathematical correctness or proof against a compromised runner. Preserve that distinction in evidence and audit. Independent reconciliation and human approval for future financial consumers need separate business decisions.

### Proposed initial technical budgets (unapproved)

These are design targets for approval and benchmarking, not provider guarantees or financial policy:

| Budget | Proposed initial target | Enforcement |
| --- | --- | --- |
| Source/compiled source | 64 KiB / 256 KiB | Before parse, storage, transfer and compile output acceptance |
| Input/output/log payload | 256 KiB / 64 KiB / 4 KiB UTF-8 | Bounded streams/serializer, no full unbounded buffering; logs off for business executions by default |
| JSON depth/keys | 16 / 2,048 | Streaming parse/schema guard; reject duplicate keys, unsafe names and excess containers |
| Rows/graph | 500 rows total; 256 calculation nodes; dependency nesting 16 | Compile/publication plan and runtime broker; no unbounded row fan-out |
| Formula code runtime | 1,000 ms CPU target, 2,000 ms wall target | Trusted interrupt plus guest CPU accounting/kill; include parsing and bridge work in attempt budget |
| Inner heap / stack / runner RSS | 64 MiB / 512 KiB / 256 MiB targets | Inner runtime plus guest process limits; provider outer allocation remains separate |
| Bridge work | 10,000 calls, 4,096 live decimal values; bounded digits matching the Stage 2 policy | Count before each call; bound operand/result allocation and free handles |
| Compile | 10 s wall, 5 s CPU, 512 MiB runner RSS targets | Compiler process tree quota/watchdog; separate from formula runtime |
| Whole remote attempt | 30 s wall, 1 vCPU target, no automatic extension | Independent broker deadline and provider expiry, including startup/transfer/teardown reserve |
| Whole mixed evaluation | 30 s wall and at most 16 code-node invocations, including expanded rows/dependencies | Application deadline and invocation reservation before fan-out; reject over-budget plans rather than trimming records |
| Admission | 2 active attempts/tenant, bounded queue of 20, per-user test rate cap | Atomic server-side counters, expiry and fair scheduling; global cap and spend kill switch |

QuickJS documents heap, stack and interrupt APIs; those do not establish a hard limit for all host/bridge/serialization allocations. Test both layers. [Embedding API](https://github.com/justjake/quickjs-emscripten)

These limits combine: the expanded calculation-node/invocation caps may reduce the effective row count below 500. Report the binding limit before execution; never drop rows silently. Queueing and provider startup can consume the full evaluation budget, so benchmark these proposed limits before approval. They do not promise that a batch of 16 cold VMs finishes within 30 seconds.

If the provider cannot enforce a precise per-process CPU cap, fixed outer vCPUs multiplied by maximum VM lifetime provide a larger hard aggregate bound, not the proposed 1-second formula CPU target. Do not label wall timeout as CPU metering. Enabling production code requires proof of the inner CPU target or approval of a documented stronger/different bound. Native bridge calls must also be interruptible or bounded; a JS interrupt cannot rescue an unbounded native call.

## 4. Execution contract

The following JSON is a design artifact for the **application-to-broker** contract, not an implemented API or client-callable endpoint. All identifiers are synthetic. Digest values are illustrative, not deployable signatures. Authentication is a signed service envelope/header outside the JSON, with audience, expiry, nonce, environment and body digest. The application resolves IDs and limits; the browser cannot choose these authority fields.

```json
{
  "contractVersion": 1,
  "executionId": "exec_demo_001",
  "attempt": 1,
  "tenantId": "org_demo",
  "purpose": "test",
  "formula": {
    "id": "formula_adjustment",
    "versionId": "formula_version_003",
    "version": 3,
    "language": "typescript",
    "sourceSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "artifactSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "compilerImageDigest": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "runnerImageDigest": "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "runtimeManifestId": "runtime_manifest_001",
    "runtimeManifestSha256": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    "dependencyVersionIds": []
  },
  "binding": {
    "formVersionId": "form_version_demo_002",
    "fieldId": "calculated_adjustment",
    "inputRevision": 7,
    "scope": "form",
    "inputRefs": { "base": "fields.base", "category": "fields.category" }
  },
  "inputSchema": {
    "version": "input_v1",
    "type": "object",
    "additionalProperties": false,
    "required": ["base", "category"],
    "properties": {
      "base": { "type": "string", "pattern": "^[+-]?[0-9]+(\\.[0-9]+)?$", "maxLength": 256 },
      "category": { "type": "string", "enum": ["staff", "contractor"] }
    }
  },
  "input": { "base": "20.10", "category": "staff" },
  "outputSchema": {
    "version": "output_v1",
    "type": "object",
    "additionalProperties": false,
    "required": ["amount"],
    "properties": { "amount": { "type": "string", "pattern": "^-?[0-9]+\\.[0-9]{2}$", "maxLength": 256 } }
  },
  "financialBindings": { "inputPaths": ["base"], "outputPaths": ["amount"], "outputSelector": "amount" },
  "decimalPolicy": {
    "id": "synthetic-policy-v1",
    "scale": 2,
    "significantDigits": 40,
    "rounding": "half-even",
    "roundingStage": "result"
  },
  "context": { "constants": { "factor": "0.9" }, "effectiveDate": "2026-12-09", "ruleVersionIds": [] },
  "limitsProfileId": "proposed_formula_small_v1",
  "limits": { "cpuMs": 1000, "wallMs": 2000, "heapBytes": 67108864, "inputBytes": 262144, "outputBytes": 65536, "bridgeCalls": 10000 },
  "audit": { "correlationId": "correlation_demo", "actorReference": "opaque_actor_demo" }
}
```

`version` on the small schema objects is envelope metadata, not a custom JSON Schema keyword. Validate the actual schema separately against a restricted schema dialect. Financial patterns alone are insufficient: enforce magnitude, precision, nullability and the decimal policy through numeric validation. Disallow remote `$ref`, attacker-supplied regexes and schema recursion. A compiled trusted schema is pinned by hash; these inline examples show the resolved contract for readability. Artifacts are transferred as bounded bytes through authenticated control-plane operations, not downloaded from customer URLs.

The required immutable runtime manifest resolves exact compiler version/options, QuickJS version, Wasm build/glue version, decimal.js version and decimal-semantics version from `runtimeManifestId` and the image digests. Requests and responses must bind that full resolved manifest hash as well as its ID in the final Stage 4B contract. Do not infer a version from a mutable image tag or accept an unknown manifest; selecting the exact builds is an open implementation decision, not an invented provider version in this example.

Success response, assembled by the trusted runner/broker:

```json
{
  "contractVersion": 1,
  "executionId": "exec_demo_001",
  "attempt": 1,
  "tenantId": "org_demo",
  "formulaVersionId": "formula_version_003",
  "status": "succeeded",
  "inputRevision": 7,
  "artifactSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "runtimeManifestId": "runtime_manifest_001",
  "runtimeManifestSha256": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
  "decimalPolicyId": "synthetic-policy-v1",
  "output": { "amount": "18.09" },
  "errors": [],
  "metrics": { "cpuMs": 12, "wallMs": 24, "bridgeCalls": 3 },
  "completedAt": "2026-12-09T12:00:00Z"
}
```

Metrics above are fictional example values. Do not present guest self-reported metrics as independently trusted provider measurements. The app accepts only a matching active attempt, nonce/body/output hashes, pinned formula/artifact/policy/runtime and current input revision. Broker authentication proves transport origin, not mathematical correctness or hardware attestation.

Failure response shape:

```json
{
  "contractVersion": 1,
  "executionId": "exec_demo_001",
  "attempt": 1,
  "tenantId": "org_demo",
  "formulaVersionId": "formula_version_003",
  "status": "resource_exhausted",
  "output": null,
  "errors": [{ "code": "CPU_LIMIT", "phase": "execute", "path": "formula", "message": "The calculation exceeded its CPU budget.", "retryable": false }]
}
```

Lifecycle: `queued -> compiling/running -> succeeded | compilation_failed | input_invalid | output_invalid | runtime_failed | timed_out | resource_exhausted | cancelled | infrastructure_failed | rejected`. An execution of a published artifact normally skips compilation. The trusted controller determines terminal status; returning a value from a killed/invalid attempt is never success. Errors include phase, stable code, safe message and bounded source location when authorized; never expose host paths, stack secrets or salary values. Compilation failure has no runnable artifact; output-invalid includes no accepted partial output. Infrastructure retries create a new attempt with the same logical idempotency key; cancelled, failed and stale outputs cannot be committed.

## 5. Reusable formula management and logical data model

Proposed entities, all tenant-owned and with composite tenant foreign keys. No tables or migrations are created in Stage 4A.

Separately, a platform-administered immutable runtime-manifest registry holds the approved compiler/runner/engine/decimal builds and their signatures, limits compatibility and disablement history. It contains no tenant source or business input. Tenants may select only approved manifests, and cannot edit that registry or upload executable runner images.

| Entity | Proposed contents and relationships |
| --- | --- |
| `formula_definitions` | organization_id, stable id/key, name, description, business owner, created_by, lifecycle; organization+key unique |
| `formula_drafts` | organization_id, definition_id, mutable source/language/input-output schemas/decimal policy/dependency declarations, revision and updated_by; optimistic concurrency |
| `formula_versions` | organization_id, definition_id, immutable version number, source hash/content reference, compiled artifact hash, schema/policy/manifest/dependency hashes, published_by/at and reviewed test-set digest |
| `formula_version_dependencies` | organization_id, parent_version_id, pinned dependency_version_id, named binding and input map; no latest-version lookup |
| `formula_version_controls` | append-audited eligibility/disablement/deprecation events and reason, independent of immutable version content |
| `formula_artifacts` | organization_id, version_id, immutable object key/digest/size and compiler/runner image identifiers; private storage, no public URLs |
| `form_calculation_bindings` | organization_id, form_version_id, field/column id, formula_version_id, input references, output selector and policy hash; immutable once form is published |
| `calculation_executions` | organization_id, purpose, principal attribution, form/submission/test reference, exact input snapshot reference/hash, pinned version/dependency closure, revision and logical idempotency key |
| `calculation_attempts` | organization_id, execution_id, attempt number, broker/sandbox reference, status, deadlines, trusted metric provenance, sanitized error, timestamps and quota reservation |
| `calculation_results` | organization_id, execution_id, accepted output snapshot/hash, policy/runtime/artifact provenance; at most one accepted result for a logical execution |

```mermaid
erDiagram
  ORGANIZATION ||--o{ FORMULA_DEFINITION : owns
  FORMULA_DEFINITION ||--o{ FORMULA_DRAFT : edits
  FORMULA_DEFINITION ||--o{ FORMULA_VERSION : publishes
  FORMULA_VERSION ||--o{ FORMULA_DEPENDENCY : pins
  FORMULA_VERSION ||--o{ FORM_BINDING : reused_by
  FORM_VERSION ||--o{ FORM_BINDING : freezes
  FORM_BINDING ||--o{ CALCULATION_EXECUTION : invokes
  CALCULATION_EXECUTION ||--o{ CALCULATION_ATTEMPT : records
  CALCULATION_EXECUTION ||--o| CALCULATION_RESULT : accepts
```

Creating/editing a draft requires manage permission. Validation/compilation requires test permission and a specific draft revision; a later edit invalidates prior compilation evidence. Publishing requires publish permission, successful contract validation, an acyclic dependency closure, reviewed vectors and an immutable artifact. Source review and tests cannot establish that arbitrary business code is correct.

Use explicit formula ownership inside an organization, not a separate user/identity store. Sharing means multiple authorized forms pinning the same version in that organization. Cross-tenant formula sharing/marketplace/imported executable artifacts is excluded initially; imports must resolve/approve local versions and compile under our trusted toolchain, not trust caller-provided binary hashes.

Deprecation prevents new bindings but can leave existing pinned forms executable. Disablement is a security kill switch that blocks both new and existing executions, including historical re-execution; previously stored results remain readable under their original permissions. Do not silently swap to another formula version. App services and database protections enforce immutable published content; operational controls are append-audited separately.

Historical reproducibility requires the complete dependency closure, exact input snapshot, constants/rule/effective-date snapshot, policy, source/artifact/compiler/engine/runner versions and test-set identity. Fix locale/timezone, ordering and deterministic serialization; deny ambient time/randomness and external reads. Retaining an input hash alone is insufficient to replay. A retired vulnerable runtime must not be resurrected for replay; show stored results and record replay unavailability, or run an explicitly approved new revision with distinct provenance.

## 6. Tenant isolation and authorization

Proposed actions: `formulas.read`, `formulas.manage`, `formulas.test`, `formulas.publish`, `formulas.bind`, `formulas.execute`, `formula_executions.read`, plus a restricted emergency-disable operation. Map them into the existing role/permission system after approval. Do not add a parallel permission framework. Business owners must decide whether formula author and publisher may be the same person for sensitive processes.

Every API/service operation authenticates the server session and validates active membership in the organization. A supplied organization ID is a selection, never proof of membership. Resolve formula/version/artifact/binding by `(organization_id, id)` and enforce tenant foreign keys/RLS. IDs must not reveal another tenant's existence. Validate owner/record access again before returning outputs and artifacts; possession of a formula id, execution id or signed URL is not authorization.

Design initial code formulas for authenticated private forms only. Using a published form grants only the narrowly bound execute capability required for that form, with actor attribution and submission permission; it does not grant reusable formula source access, draft testing or arbitrary formula execution. Public/anonymous code-form execution remains disabled pending a separate abuse, quota and privacy review. Existing ordinary public forms remain unchanged.

Use separate broker credentials/projects for development Preview and Production; a signed environment/audience field prevents cross-environment replay. Pin a short expiry and single-use attempt nonce; durable idempotency guards retries. The broker accepts no caller-selectable tenant outside the authenticated application envelope and never performs its own broad tenant lookup.

Service-role persistence may be needed for specific execution records. Such a path must still enforce the authenticated service decision and explicit tenant ownership; a service-role key bypasses RLS and cannot serve as the sole authorization control. No service-role key enters a sandbox. Source/artifact reads and sensitive result snapshots require dedicated access checks and short-lived authorized transport.

## 7. Threat model and mitigations

All controls below are proposed and must be tested. The final column specifies evidence, not tests already executed.

| Threat/scenario | Impact | Preventive controls | Detection | Containment/recovery | Required test |
| --- | --- | --- | --- | --- | --- |
| Malicious code escapes JS realm or abuses a host bridge | Guest runner compromise; possible data disclosure | Narrow JSON/decimal bridge, no Node/module globals, audited pinned QuickJS/Wasm; outer microVM contains host-process escape | Crash telemetry, invalid bridge messages, sandbox health alarms | Kill/delete environment, disable affected runtime manifest, patch/review | Known escape patterns, prototype pollution, bridge fuzzing, engine vulnerability regression corpus |
| Infinite loops, recursion, CPU/native-call abuse | Worker starvation and cost | Interrupt budget, stack limit, bounded native calls, process CPU accounting and independent VM expiry | Budget trips, active CPU/runtime metrics | Reject result, release quota after confirmed stop, tenant throttling | Loops, deep recursion, expensive string/regex/decimal operations; no accepted partial output |
| Heap, compiler or serialization memory exhaustion | OOM/host crash | Inner heap, process RSS, compile isolation, byte/container/handle limits | OOM statuses and RSS high-water marks from trusted layer | Destroy attempt; no shared worker poisoning; circuit-break crash clusters | Huge arrays/strings, buffers, repeated decimal handles, oversized compiler AST and output |
| Read secrets/environment/metadata | Credential theft | No secrets in guest image/env, no cloud workload identity, deny metadata egress, no process/env API | Canary monitoring and image/environment attestations | Rotate exposed control-plane credentials if compromise suspected; disable service | Access process/env, proc files, cloud metadata and planted nonproduction canaries |
| Filesystem traversal or persistence | Read artifacts/inputs from other attempts; write malware | No guest file capability; fixed trusted paths; one-attempt VM; no mounts, customer snapshots or reusable state | Unexpected scratch growth/artifact paths/lifecycle snapshots | Destroy/quarantine, verify deletion/retention, rebuild clean images | ../, absolute/symlink/proc paths, before/after attempt residue checks |
| Network/DNS exfiltration or SSRF | Leak salaries/source, reach databases/control plane | Deny-all at creation, no port/private network attachment; no network APIs | Independent egress observation and controlled DNS sink | Stop VM, block affected profile, investigate disclosure scope | DNS, IPv4/v6, metadata, loopback and indirect protocol probes from real guest |
| Cross-tenant ID substitution/cache confusion | Other tenant source/results/data disclosure | Composite tenant lookups/FKs/RLS, signed tenant binding, no customer state reuse; cache only authorized immutable artifacts | Authorization denial audit and mismatched request hashes | Reject request, invalidate suspect cache, tenant-scoped incident response | Two-tenant matrix for definitions, versions, binds, artifacts, attempts, outputs and downloads |
| Unauthorized testing/execution or revoked user | Unauthorized business calculations/data | Explicit per-action checks, private-form binding grants, check membership at dispatch/commit | Denial events, anomalous actor/rate telemetry | Cancel pending work and reject late commits | Employee invokes admin test, disabled membership, suspended tenant, stale actor, anonymous request |
| Version/source/artifact tampering | Silent change to financial calculations | Immutable versions, digest-bound compilation manifests, private artifacts and trusted image allowlist | Digest/signature mismatch alarms, append audit | Disable compromised version, preserve previous results, require new reviewed version | Replace source/artifact after publish, swap compiler version, cross-version response substitution |
| Dependency manipulation, hidden formula call or cycles | Undeclared reads, incorrect ordering or runaway calls | Explicit versioned manifest, closed graph expansion, no runtime formula RPC/import, cycle/depth/node checks | Publication errors and undeclared bridge call rejection | Refuse publication/execution; require new version | Key/ID/row/aggregate cycles, dynamic dependency requests, dependency disablement after queueing |
| Malformed/oversized JSON, schema or output | Crash, injection, persistence of invalid values | Bounded parser, strict schemas and safe-key guards; trusted serializer does not invoke customer getters in app | Contract error codes and byte-limit counters | Reject output and clear all derived results | Deep/duplicate-key JSON, extra keys, NaN/Infinity, prototypes, getter/toJSON/proxy exceptions, output flooding |
| Broker/runtime service compromise | Forged results, exposed input snapshots | Minimal broker privileges, authenticated body/attempt binding, no DB access, app-side contract/digest checks; review signed runner distribution | Independent audits, artifact integrity monitoring, suspicious result/metric changes | Kill switch, credential rotation, mark affected results for review, do not auto-recalculate finalized records | Simulate validly authenticated but forged/stale responses; exercise quarantine and result review |
| Tenant DoS/quota bypass | Exhaust provider quota and block other tenants | Atomic quota reservation, per-user/tenant/global limits, bounded fair queue and total per-evaluation budget | Queue delay, spend/rate alarms, rejected admission counts | Tenant circuit breaker, global pause, reaper cleanup | Parallel duplicate requests, retries, row fan-out, aborted browsers and queue saturation |
| Logs/errors used for data exfiltration | Leak authorized sensitive data through broad logs | Business logs off; bounded sanitized diagnostics; restricted source/input/error access, no raw code/input in shared audit | Secret/sensitive-data canaries in test telemetry | Quarantine logs, revoke broad access, apply retention/deletion process | Source throws salary as message, floods console, embeds HTML/control characters or secrets in field names |
| Cancel/timeout/retry races | Double execution/commit, stale values accepted | Attempt state machine, revision/nonce match, single accepted result uniqueness, idempotent business transaction | Reconciliation mismatches and duplicate-attempt events | Discard stale result; retry only infrastructure failure under same logical operation | Stop after output before commit, duplicate callbacks, out-of-order Preview replies, crash after commit |
| Financial Number conversion or incorrect authored rule | Rounding errors or wrong pay | Decimal capability path and schema mapping, static diagnostics, reviewed vectors/approvals; no implicit conversion | Decimal compatibility tests, reconciliation/review alerts | Reject incompatible outputs; correct through explicit new business revision | 0.1+0.2, large decimals, negative ties, repeated division and deliberate Number coercion |

Runtime compromise cannot be completely detected by checking result shape or a broker signature: a compromised trusted runner can forge a schema-valid wrong answer. For high-risk calculations, consider independent recomputation under a separately administered trusted implementation and human review; this is an additional business requirement/cost, not a guarantee provided by sandboxing. Shared-hardware side channels and malicious but authorized business logic remain residual risks.

## 8. Integration with the existing platform

**Builder:** retain Basic/Advanced behavior. Future Code authoring stores drafts through authenticated services and tests them remotely with synthetic input by default. Never run module initializers, a compiler plugin or customer code for browser autocomplete/validation. Treat downloaded source/errors as text. Code mode stays unavailable until the runtime is provisioned and accepted.

**Engine:** keep current synchronous expression APIs unchanged for legacy/expression-only schemas. Add a provider-neutral planning contract and asynchronous execution interface in a separate module/package in Stage 4B. Reuse expression evaluation, dependency/reference rules and error conventions. Do not scatter Supabase or provider SDK imports into domain logic.

The reserved `inputRefs: string[]` contract is an allowlist, not yet a complete named input mapping. Stage 4B must add an explicitly versioned binding manifest with named input mappings, output selector and pinned schema/runtime hashes. Resolve output objects to the declared scalar selected for each existing calculated field; do not inject an arbitrary object into today's numeric field contract. Legacy/expression configuration stays unchanged, and code-bearing publication remains refused until the full binding/runtime validation path exists.

**Renderer:** inject a host-owned async calculation provider for code-bearing schemas. Evaluate the mixed graph server-side, return derived values plus errors and input revision, show pending/error states and disable submission while pending. Debounce explicit recalculation; no cost-generating remote call on every keystroke by default. Abort client requests when inputs change, clear old derived values immediately and ignore late revision responses. Abort is not proof that a VM stopped; the broker remains responsible for deadlines and cleanup.

**SubmissionService:** introduce an async preparation path for code-bearing versions only. Revalidate inputs/lookups, load pinned definitions and compute authoritative results before opening the final write transaction. Do not hold DB locks during remote execution. At commit, compare the exact captured input/form/record revision and access state, then atomically store submission/detail rows, result provenance, approval start and audit. Never trust a browser test or Preview result. Existing expression-only flows keep their synchronous domain evaluation.

**Publication:** in addition to current schema validation, resolve immutable formula versions and dependency closure under the tenant, validate typed input bindings/output selectors/policies and pin the complete manifest. Do not simply relax today's unavailable-runtime guard; enable through the new validated orchestration capability. Published forms store references/manifests rather than executable source; historical schemas are not reinterpreted.

**Audit/storage:** introduce repository interfaces for formula/version/attempt/result persistence and use existing Supabase adapters/RLS conventions behind services. Reuse private storage via StorageService, with tenant-scoped artifact/input snapshot keys. General audit stores actor, action, IDs, version/digest, status and timing, not source, salaries or bank data. Sensitive source/input/output retention is separate, encrypted and permission-restricted. Prefer transactional outbox/DB RPC patterns for business-result and audit consistency; if required audit persistence fails, do not report committed business success.

**Future Payroll:** consume the same generic orchestrator using tenant employee snapshots and pinned statutory/company rule versions, then retain results and approval provenance. No current employee/payroll domain is inferred from platform membership. Finalization must bind the approved input/result revision and must fail if a calculation is unsuccessful, stale, disabled or unverifiable. Payslip generation and payment execution remain separate later capabilities.

## 9. Decimal compatibility and dependency strategy

### Wire values and financial scripting

Financial wire inputs and outputs remain exact decimal strings. Inside the restricted realm, schema-declared financial inputs become opaque decimal handles, not JS Numbers and not objects with implicit numeric coercion. Strings/categories and booleans remain ordinary contract values. The output adapter serializes approved decimal handles to fixed-scale strings using the pinned policy. A source author's returned bare Number or manually formatted string for a financial output is rejected.

Expose a narrow bounded decimal API such as add/subtract/multiply/divide/compare/min/max/sum and approved constants. Its trusted implementation must share the Stage 2 decimal policy behavior, including working precision, missing/type errors, bounds, division by zero, each-operation rounding and field-boundary rounding. Mint handles only from validated financial inputs, pinned constants/rule values and decimal operations; do not provide a general convert-arbitrary-computed-JS-string-to-money escape hatch. Permit only explicitly bounded integer-count conversion where justified and tested. Prevent implicit valueOf/Number conversion and enforce handle ownership per attempt.

The decimal bridge's registry stays in the trusted runner with serialized, validated capability messages; do not expose host objects, memory pointers or a reference into Next.js. Pin and review bridge bootstrap/intrinsics and handle lifetime behavior. Charge bridge work and serialization to resource limits. A forged, expired, cross-attempt or unknown handle fails closed.

This is a **restricted financial scripting profile**, not unrestricted Node/JavaScript financial arithmetic. JS numeric operators on financial handles are invalid; use decimal helpers and decimal comparisons. Static/type diagnostics help authors, but TypeScript types alone cannot prevent runtime coercion. Running arbitrary `Number(input) * rate` and then accepting a returned decimal-looking string would violate the requirement. Approval of this profile is required before enabling financial scripts. Sandbox isolation also cannot prove that an authorized customer's tax formula implements the law correctly.

Policies/constants in the example contract are synthetic. No statutory rates or business rounding choices are approved by this design.

### Mixed graphs and reusable formulas

Represent a code node as a pure version-pinned transformation with explicit input mapping and a selected declared output. Named local JS variables are internal to the script; external dependencies are the complete signed input manifest, not inferred only by source-text scanning. Code has no field/database accessor and receives no other input values, so dynamically guessing a key cannot read undeclared fields.

At publication, expand expression-field, row-column, aggregate, code-node and reusable-formula dependencies into a scoped DAG. Normalize field keys/IDs, distinguish form and current-row scope, reject self/circular/unknown references and enforce graph/depth budgets even for conditional branches. Bind upstream results as typed inputs. Evaluate rows independently; any error invalidates the evaluation and clears dependent outputs using the Stage 2 contract.

For the first release, **no formula-to-formula calls from running customer code**. Reuse is declarative: a formula may list pinned reusable dependencies with typed input mappings; the orchestrator evaluates them in the DAG and injects their outputs. There is no getFormula/latest lookup, recursive RPC or dynamically selected dependency. Dependency expansion has a maximum depth/node count and a total evaluation budget in addition to per-node budgets. General JavaScript recursion within one script remains subject to stack/CPU limits; recursive reusable-formula graphs are rejected. Broader runtime calls require a later design review.

Crossing a calculated-field/node boundary uses the source node's declared output policy, as Stage 2 already does. Incompatible downstream policies require an explicit binding/rounding decision, not an automatic conversion. Keep legacy Number nodes identifiable; do not promote their results to a claim of exact financial provenance. Financial code bindings must reject unapproved legacy-Number inputs or require an explicitly reviewed conversion/version migration. Do not silently alter existing forms.

## 10. Security test and acceptance plan

No tests in this plan were executed in Stage 4A. A mock broker or local interpreter test cannot prove provider network/resource/isolation controls.

| Test family | Local checks using synthetic fixtures | Real isolated environment acceptance |
| --- | --- | --- |
| JS/TS contracts | Valid single-entrypoint source, nested conditions/loops within limits, TS annotations; invalid syntax/compile diagnostics; fixed flags and import/plugin rejection | Pinned compiler actually produces/executes equivalent JS and TS artifacts in separate sandboxes, no compilation side effects in app |
| Input/output | Decimal strings, types, nullability, additional keys, duplicate keys, depth/byte limits, invalid outputs/getters/proxies/cycles and large serialized values | Overlimit streams terminate without buffering unbounded guest output; unauthorized result envelope cannot spoof success |
| Time/CPU/memory | Attempt state machine and simulated resource statuses | Infinite JS loop, expensive native call, recursion, heap/stack/native RSS/CPU/compiler exhaustion; measured enforcement and app survival |
| File/network/secrets | Verify disallowed capability manifest, no app credentials in dispatch, path and endpoint rejection | Read/write/host mount/proc/module/shell probes; DNS/IP/v6/metadata/network probes; canary secrets absent; zero exposed ports; deny-all active before input delivery |
| Tenant/auth | Two-tenant service/repository/RLS fixtures for every entity and artifact; roles, revocation, stale principals, private-form execute grant | Real concurrent attempts cannot see each other's source, files, outputs or caches; provider identities cannot reach app DB/control plane |
| Immutability/dependencies | Draft revision race, version/artifact tampering, pinned transitive closure, disabled/deprecated versions, form/row/aggregate/formula cycles | Tampered artifact refused by runner; clean images cannot load caller-supplied dependencies; disablement prevents commit after execution |
| Decimal parity | Stage 2 golden vectors for exact fractions, 0.1+0.2, large strings, negative ties, precision/stages, missing values, zero division and independent rows | Same JS/TS, expression, Preview and authoritative submission results for matched operation graphs/policies; implicit Number coercion and forged financial outputs rejected |
| Failure/audit | No business writes on failed computation; audit/result transaction tests, duplicate attempts, input revision change, no stale Preview result | Kill broker/runner mid-attempt; provider outage, lost response, delayed callback, teardown failure; reaper leaves terminal trace and no zombie VM |
| Reproducibility | Exact pinned inputs/constants/manifests yield same outputs; stored output remains immutable | Repeat on clean images across approved hosts; retired runtime replay fails explicitly; no ambient clock/random/locale effects |
| DoS/operations | Atomic quota accounting, admission fairness, cancellation and bounded retry tests | Concurrent stress within approved nonproduction quota; spend circuit breaker and recovery without exposing production data |

Release gate: every mandatory control has configuration evidence plus a passing real-runtime test. Review dependency advisories, compiler/runner artifact provenance and bridge fuzz results. Confirm data processing/retention/region suitability for employee data. An independent security review is required before production enablement; ordinary application unit tests or passing arithmetic examples are insufficient.

## 11. Deployment and operations

Keep Preview/dev and Production broker projects, service identities, artifact stores and Supabase environments separate. Initially use only synthetic data. No provider provisioning or deployment is authorized by Stage 4A. Do not infer Preview settings from local environment files.

Vercel documents region-dependent metering for CPU/memory and other sandbox resources. Build a cost model from actual attempts, provisioned lifetime, creation and artifact/storage/transfer use, including failed tests, retries and row fan-out. Do not quote a fixed per-formula price or assume billing granularity follows millisecond formula duration. Verify the account's current plan, minimum billing units, region and quotas before selection. [Pricing/quotas](https://vercel.com/docs/sandbox/pricing), [regions](https://vercel.com/docs/sandbox/concepts/regions)

Maintain metrics for queue age, admission rejection, compile/runtime failure, output invalidation, resource trips, teardown/reaper latency, CPU/memory use and spend, separated by trusted metric provenance. Logs must not contain input/source/output values by default. Audit access to source and retained snapshots. Define retention and deletion for personal information independently of formula immutability.

An external watchdog/reaper must survive app request termination. Avoid long DB transactions and do not assume a Vercel Function continues after an HTTP response. Decide whether the budgeted orchestration fits the deployed function duration; otherwise use an approved durable queue/worker design. Do not add queue infrastructure silently. All jobs carry actor/environment/revision and recheck authorization; source alone is not authority.

Pin compiler, interpreter, Wasm glue, decimal implementation, OS image and runner image by immutable manifest/digest. Retain license notices/SBOM and perform dependency/security review before adding them in Stage 4B. Patch through a new reviewed runtime manifest and compatibility vectors; do not overwrite a manifest underpinning historical calculations. Separate runtime disablement from content mutation. Support tenant/version/runtime/global kill switches and a rehearsed incident procedure.

### External provider verification required

| Item | What documentation establishes | What remains to prove for this application |
| --- | --- | --- |
| Compute boundary | Vercel describes per-sandbox Firecracker isolation | Selected account/region uses expected isolation; teardown and cross-attempt tests; residual side-channel acceptance |
| Egress | Explicit deny-all is documented | Enforcement from our exact runner across protocols, DNS and metadata; trusted control-plane file transfer works without guest egress |
| Resource/lifecycle settings | SDK exposes allocation, expiry and lifecycle controls | Inner CPU/host RSS limits, hard kill behavior, default persistence override, no resumable customer state, reaper reliability |
| Storage/log privacy | A sandbox has guest filesystem and provider operations | Provider logging, snapshots, retention, deleted-disk handling, metadata/telemetry access and guest-injected environment contents |
| Region/commercial terms | Regions and resource-based billing are documented | Approved data location/processing terms, exact plan permissions, quotas, budgets and measured cost |
| Inner JS/TS implementation | QuickJS embedding offers limits; TS has compiler configuration | Specific pinned builds, disabled loaders, deterministic APIs, bridge isolation, compiler flag enforcement and decimal parity |
| Performance/integration | Remote SDK integration is possible | End-to-end latency/throughput, function timeout fit, operational authentication and environment separation |

## 12. Stage 4B implementation breakdown

Each slice needs focused tests and a factual report. Stage 4A authorizes none of these changes yet.

1. Approve provider, financial scripting profile, runtime/compile/contract versions, budgets, permissions, region/retention and author/publisher policy.
2. Add provider-neutral async planning/execution contracts with explicit capability negotiation, typed manifests and fail-closed runtime availability. Retain synchronous expression compatibility tests.
3. Implement tenant formula draft/version/binding/attempt/result repositories and reviewed append-only migrations, private artifacts and access/RLS tests. Reuse platform identities, storage and audit.
4. Implement isolated compile pipeline and immutable signed artifact manifests; prove fixed flags/import restrictions and that no employee input enters compilation.
5. Implement trusted runner, bounded decimal bridge and candidate provider adapter in nonproduction. Run adversarial real-runtime controls before exposing execution to users.
6. Add async mixed-DAG orchestration, dependency version pinning, quotas, attempt persistence, idempotent result/audit commit and cleanup/reaper. Test failure/revision/authorization races.
7. Integrate explicit Code authoring/testing, async renderer states and authoritative submission. Preserve blue Basic/Advanced UX, ordinary public forms and existing historical schemas. Do not use the hosted Visitor form as a fixture.
8. Complete independent security/privacy review, operational runbooks and approved Preview acceptance. Production, commits, pushes and merges require separate explicit approval.

## 13. Decisions requiring owner approval

1. Primary managed Vercel Sandbox plus restricted QuickJS/Wasm design, and self-managed Firecracker as the fallback rather than a shared application isolate.
2. Restricted financial scripting profile using opaque decimal values; no unrestricted Node APIs, customer modules or dynamic formula calls. Clarify which nonfinancial JS features must be supported.
3. Proposed technical limits, batching/row strategy, expected volume, acceptable test/Preview latency and spend ceiling. No latency SLA is established here.
4. Region, data processing terms, personal-data retention, deletion and acceptance of shared-hardware residual risks.
5. Formula permission mapping and whether sensitive publication requires a different reviewer. Private authenticated forms first; public code-bearing forms disabled initially.
6. Immutable version/dependency/runtime-manifest model, emergency disablement semantics and historical replay policy for retired vulnerable runtimes.
7. Decimal/rounding business policy and explicit treatment of legacy Number dependencies. No tax policy is inferred.
8. Need for durable queue/worker infrastructure and an independent broker identity/project, plus who operates the external reaper and incident response.

## 14. Risks, unresolved questions and stage boundary

- No sandbox configuration has been tested. Documented controls must not be called deployed security guarantees.
- QuickJS/Wasm isolation, guest quotas, decimal capability identity, bounded serialization and TypeScript toolchain hardening need a proof of implementation; the exact pinned builds are not selected in this stage.
- An inner heap limit does not cap compiler/host RSS; a vCPU allocation is not a measured CPU-time budget; stopping a client request does not terminate a VM. These distinctions are blocking acceptance requirements.
- Blocking egress does not prevent an authorized formula from placing sensitive input into its permitted output. Input minimization, output schema/access restrictions, review and retention are still necessary.
- Infrastructure isolation cannot verify a customer-written tax/financial rule's correctness. Restricted decimal arithmetic prevents a class of representation errors, not business-policy mistakes or malicious authorized publishers.
- Runtime/provider compromise can expose inputs and forge plausible outputs; minimal privileges reduce impact but do not eliminate this risk. External service trust and privacy review are explicit decisions.
- The Stage 3 fresh offline frozen-lockfile check failed on missing cached registry metadata under an unsupported Node version. This architecture stage did not install dependencies or resolve that environment issue; Stage 4B needs a verified supported toolchain before adding runtime packages.
- Only this architecture document is created in Stage 4A. No API, compiler, execution runtime, Code editor, database entity/migration, payroll, payslip or contract capability is implemented. No existing calculation behavior or branding is modified.

Review this design before Stage 4B. No commit, push, merge, deployment or hosted-data modification is performed or authorized by this document.

## 15. Assessment evidence and repository state

This section records the original Stage 4A assessment before the owner's conditional acceptance. Its file counts/status are historical; the subsequent feasibility preparation and current status are recorded in report 14.

Source inspection and current official documentation research were performed. No runtime/security tests, builds, browser sessions or local servers were run in this architecture-only stage. Documentation links were consulted on December 9, 2026; account-specific settings were not inspected. Provider documents can change, so recheck them when selecting/pinning the implementation.

Exact branch/HEAD/status and preservation verification follow.


Branch: `feat/form-builder-ux-redesign`. HEAD: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`. Staged files: none.

Created only `docs/form-builder/13-STAGE4A-RUNTIME-ARCHITECTURE.md`. SHA-256 comparisons confirmed that all 43 pre-existing modified/untracked files, including Stage 2/3 reports and screenshots, retained their original bytes. No prior files were removed. The full status below includes that preserved work; it is not a list of Stage 4A source edits.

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

Documentation checks: three JSON request/response examples parsed successfully as JSON; all 14 requested design sections are present. These checks do not execute customer source or verify runtime security. No tests/builds/dependency installs were run in this stage. No commits, pushes, merges, deployments or hosted-data changes occurred.
