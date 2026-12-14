# Stage 4B: synthetic runtime feasibility preparation

Date: December 9, 2026. Status: **local preparation complete; real-environment feasibility blocked, not demonstrated**.

The owner conditionally accepted Stage 4A and authorized a tightly scoped nonproduction feasibility exercise. This is not approval for customer-facing Code execution, production activation or the complete runtime. No business data, customer source, employee data or production credentials were used. The Form Builder, renderer, calculation engine, submission service and Visitor Registration Form were not changed in this exercise.

## Review corrections incorporated

Report 13 now records conditional acceptance and explicitly requires:

- `deny-all` at sandbox creation, zero exposed ports, no persistent Drives or customer snapshots, no in-attempt package installation or network-policy relaxation.
- A restricted non-root runner without unnecessary sudo privileges or Linux capabilities. Test actual identity, groups, privilege escalation and environment isolation; do not assume the provider default user is suitable.
- Explicit QuickJS context/runtime lifecycle and bounded result conversion. The inspected module-level convenience evaluator removes its configured memory limit before dumping. Independent process RSS limits and a whole-process/VM watchdog remain mandatory.
- Signed response attribution and attempt integrity must not be described as proof of calculation correctness. Future financial reconciliation and human review need separate decisions.

Provider documentation confirms a default unrestricted outbound policy and an explicit deny-all mode including DNS. Provider security documentation describes privileged guest operations. These are reasons for testing the selected configuration, not evidence that the required configuration has been deployed. [Firewall](https://vercel.com/docs/sandbox/concepts/firewall), [security model](https://vercel.com/docs/sandbox/concepts/security), [QuickJS convenience implementation](https://github.com/justjake/quickjs-emscripten/blob/main/packages/quickjs-emscripten-core/src/module.ts).

## What exists locally

The standalone `tools/stage4b-feasibility/` directory is not imported by the application and has no package dependencies or provisioning path:

| File | Purpose |
| --- | --- |
| `preflight.mjs` | Reports presence of prerequisites and Node support without printing values, loading `.env` files, authenticating, making network requests or creating resources. Always reports live execution unavailable. Presence is not configuration validation. |
| `result-binding.mjs` | Narrow synthetic HMAC response-verification experiment with explicit environment, tenant, attempt, nonce, input revision, artifact/runtime hashes, deadline, terminal status and output checks. Rejects duplicate-key/noncanonical fixture encodings. No execution, business writes or financial arithmetic. |
| `feasibility.test.mjs` | Focused Node tests for prerequisite reporting and signed synthetic result rejection/acceptance. A public fixture key signs fixtures locally; it must never be used remotely. |

The result experiment uses synthetic integer output `{ "value": 42 }`. No JavaScript calculation ran in an isolated environment. Acceptance proves only the local verifier's behavior. It is not a deployed broker, a general production contract, tenant authorization, durable replay protection or a decimal bridge. Its one-time consumption flag is process-local and is not safe for distributed admission/commit. Production integration would require the reviewed durable state machine, atomic state transitions, key rotation, authorization, schema and protocol review. Even a correctly authenticated response may be mathematically wrong.

No provider SDK, compiler, interpreter, runtime image or other dependency was installed or selected. Dependency licenses, transitive notices, security advisories and immutable provenance must be reviewed before installing a candidate runner toolchain. No permanent CPU, memory, size, concurrency or financial policy was introduced; the fixture's 8 KiB payload cap is local test scaffolding only.

## Executed verification

| Check | Actual result |
| --- | --- |
| `node --test tools/stage4b-feasibility/feasibility.test.mjs` | 18 tests passed; 0 failed. About 0.28 seconds reported by Node. |
| `node --check` for all three `.mjs` files | Passed. |
| `git diff --check` | Passed; Git warns about existing lockfile LF/CRLF handling. Lockfile bytes were not changed. |
| `node tools/stage4b-feasibility/preflight.mjs` | Fails prerequisites as intended: unsupported Node and all seven configuration items absent. |
| Supported-toolchain verification | Not run. Actual host is Node 26.13.1; repository requires >=20 and <23. Node 22 remains the intended supported toolchain. Local test success under Node 26 is not a supported-toolchain pass. |
| Platform typecheck/build/regression suite | Not run: no application/TypeScript changes. Only lightweight syntax and focused standalone checks were run. |
| Provider/security/resource/cost tests | **NOT RUN**. No sandbox, remote compiler, runner or broker exists from this exercise. |

Local tests cover wrong signing key, changed bytes, malformed MAC, environment/tenant/execution/attempt/nonce/revision/artifact/runtime mismatch, stale/future timestamps, deadline equality, inactive/cancelled attempts, replay, runtime failure, malformed/oversize/duplicate-key payloads and invalid outputs. Failed checks do not consume the attempt.

## Blocking prerequisites

The shell has none of `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` or `VERCEL_OIDC_TOKEN`. No local `.vercel/project.json` linkage was found. Existing application `.env` files were not loaded or printed, and production credentials were not used. The operator must identify an authorized **nonproduction** team/project and approved region before any billable request. That information was requested from the owner; no response was available when this report was prepared.

Also needed: supported Node, approved trial spend ceiling, selected provider account entitlement/quotas, a reviewed pinned data-free runner artifact/image and runtime manifest, and independently operated expiry/cleanup controls. The preflight's `STAGE4B_*` names are local operator placeholders, not Vercel SDK configuration fields. It recognizes only the token-based preparation path; OIDC authentication would require explicit adaptation. Do not paste credentials into chat; supply them through the approved local credential mechanism for the nonproduction account.

There is deliberately no `--live` switch. Supplying environment variables alone does not provision resources or establish security. The next step after environment identification is a reviewed candidate provider/runner probe implementation, not customer enablement. This report does not claim the entire feasibility exercise is finished.

## Real-environment gate sheet and run sequence

All seven real-environment gates below remain **NOT RUN**. Use a separate disposable environment per probe, synthetic inputs and secret canaries only. Configure a trial spend cap before requests; sequence resource-exhaustion probes to respect the development machine and nonproduction quota. Never run customer payloads locally, in a browser, in Next.js, in Node `vm`, or through a shell.

| Gate | Probe and required evidence |
| --- | --- |
| 1. Network disabled from creation | Record sanitized create request with explicit `deny-all`, no ports, no Drives/snapshots/private mounts and nonpersistent lifecycle. Read back effective policy before data transfer. Test raw DNS, IPv4/IPv6, HTTP/TLS, metadata, private addresses and localhost from the guest using trusted diagnostics and separately from the customer realm. A missing `fetch` global alone does not prove VM egress control. No network relaxation during the attempt. |
| 2. Restricted runner + synthetic JS | Establish reviewed UID/GID, no sudo, empty supplemental groups/unnecessary capabilities, no-new-privileges, fixed working paths and minimal environment before evaluating source. Record effective controls. Execute a fixed nonfinancial `6 * 7` fixture only in restricted QuickJS/Wasm inside the remote VM. Reject customer shell, Node APIs, imports, dynamic evaluation and host object access. Do not launch the trusted runner as the provider's unrestricted default user. |
| 3. Filesystem/network/secrets | Probe loaders, `require`, `process`, `fetch`, sockets, filesystem/WASI imports and bridge escapes. Place synthetic file/environment canaries outside the customer realm; assert no canary is returned. Capture capability manifest and sanitized failure classes, not environment dumps. Provider credentials must be absent; do not introduce real credentials to test their exposure. Guest filesystem existence is distinct from customer capability access. |
| 4. CPU/memory/timeout | Test infinite loop, recursion, allocation, oversized/cyclic/getter/proxy output, expensive bridge/native work and a deliberately unresponsive runner. Keep QuickJS limits active through serialization. Independently measure guest process-tree CPU/RSS and outer allocation/lifetime. Prove enforced process-tree memory constraints and external VM kill. An inner heap cap, allocation setting or abandoned HTTP request alone is insufficient. Record measured values and terminal status; no invented pass thresholds. |
| 5. Termination/cleanup | Kill an active attempt, verify process and VM termination via provider state, and exercise cleanup after lost controller/runner responses. Stop/delete on every outcome. Independently reconcile created resource IDs after client failure and verify no persistent customer state/snapshot. A failed creation with uncertain outcome also needs reconciliation. Cleanup failure fails the gate. |
| 6. Stale/mismatched results | Repeat the local rejection cases through an authenticated candidate broker and actual remote result path. Exercise cancellation, input revision changes, retries, duplicate/delayed callbacks and independent concurrent attempts. Require durable atomic one-time acceptance and current authorization/revision before commit. No business record writes in this exercise. Record service provenance without claiming correctness attestation. |
| 7. Usage/cost | Capture sandbox IDs, region, creation/transfer/startup/execution/teardown times, billed/provisioned lifetime, resources, failures/retries and provider usage export. Reconcile with account billing and approved spend ceiling. Do not derive a per-formula price solely from execution milliseconds. |

Prebuild dependencies only in a separate input-free build environment; execution sessions receive a pinned reviewed bundle/image via the provider control plane. Verify the chosen provider actually supports the proposed image/artifact path rather than assuming arbitrary image loading. No dependency downloads occur in data-bearing sessions. If restricted identity, deny-all transfer, process enforcement or lifecycle controls cannot be demonstrated, mark feasibility failed and retain code execution unavailable. Do not automatically switch to the fallback provider.

TypeScript's separate compile environment, bounded decimal bridge/Stage 2 golden-vector parity and full mixed-DAG orchestration remain later gates before any financial or customer execution. Synthetic JS success would not prove those capabilities. Real evidence must include configuration, exact immutable versions, measured outputs/failure statuses, cleanup verification and limitations. An empty result or a denied capability without a functioning positive control is not sufficient evidence.

## Changed files and scope

Only these paths were created/updated in this exercise:

1. `docs/form-builder/13-STAGE4A-RUNTIME-ARCHITECTURE.md` — acceptance status and review corrections; original assessment evidence explicitly historical.
2. `docs/form-builder/14-STAGE4B-FEASIBILITY.md` — this factual report and outstanding gate sheet.
3. `tools/stage4b-feasibility/preflight.mjs`.
4. `tools/stage4b-feasibility/result-binding.mjs`.
5. `tools/stage4b-feasibility/feasibility.test.mjs`.

No application integration, Code editor, formula tables/migrations, payroll, payslips, contracts, commits, pushes, merges, deployments or hosted-data changes. Blue branding remains untouched. Prior work is preserved; the status below includes pre-existing Stage 2/3 changes.

## Repository verification

SHA-256 comparison confirmed all 43 pre-existing modified/untracked files other than the deliberately revised report 13 retained their original bytes. No prior files were removed. Nothing is staged. Branch: `feat/form-builder-ux-redesign`. HEAD: `5db1cfac55f25d0e7625cce0d6bafca2872244ad`.

The preflight's explicit Node process exit code was **2** (missing/unsupported prerequisites), confirmed through PowerShell `$LASTEXITCODE`.

Exact `git status --short --untracked-files=all`:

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
