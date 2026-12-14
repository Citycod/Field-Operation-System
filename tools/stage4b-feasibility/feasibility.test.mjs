import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { inspectPrerequisites } from './preflight.mjs';
import { acceptSyntheticResult } from './result-binding.mjs';

const key = Buffer.alloc(32, 7); // Public synthetic test key. Never use for remote authentication.
function fixture() {
  const expected = {
    environmentId: 'synthetic-dev', tenantId: 'synthetic-tenant-a',
    executionId: 'execution-a', attemptId: 'attempt-a', nonce: 'fixture-nonce-a',
    inputRevision: 'revision-a', artifactSha256: 'a'.repeat(64),
    runtimeManifestSha256: 'b'.repeat(64),
    state: 'running', consumed: false, startedAt: 1000, deadline: 2000,
  };
  const { state, consumed, startedAt, deadline, ...binding } = expected;
  return { expected, payload: { ...binding, completedAt: 1400, status: 'succeeded', output: { value: 42 } } };
}
function accept(payload, expected, now = 1500, signingKey = key) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const mac = createHmac('sha256', signingKey).update('stage4b-synthetic-result-v1\n').update(text).digest('hex');
  return acceptSyntheticResult(text, mac, key, expected, now);
}

test('preflight reports missing prerequisites without exposing credential values', () => {
  const report = inspectPrerequisites({ VERCEL_TOKEN: 'synthetic-secret-canary' }, '22.0.0');
  assert.equal(report.supportedNode, true);
  assert.equal(report.configurationPresent, false);
  assert.equal(report.liveExecutionAvailable, false);
  assert.equal(JSON.stringify(report).includes('synthetic-secret-canary'), false);
});
test('preflight rejects unsupported toolchains', () => {
  for (const version of ['18.0.0', '23.0.0', '26.13.1', 'invalid']) {
    assert.equal(inspectPrerequisites({}, version).supportedNode, false);
  }
});
test('presence of all configuration never enables remote execution', () => {
  const names = inspectPrerequisites({}, '22.0.0').checks.map(check => check.name);
  const report = inspectPrerequisites(Object.fromEntries(names.map(name => [name, 'synthetic'])), '22.0.0');
  assert.equal(report.configurationPresent, true);
  assert.equal(report.liveExecutionAvailable, false);
});
test('correct synthetic result accepted once; replay rejected', () => {
  const { payload, expected } = fixture();
  assert.deepEqual(accept(payload, expected), { accepted: true, output: { value: 42 } });
  assert.equal(accept(payload, expected).reason, 'INACTIVE_ATTEMPT');
});
for (const name of ['environmentId', 'tenantId', 'executionId', 'attemptId', 'nonce', 'inputRevision', 'artifactSha256', 'runtimeManifestSha256']) {
  test(`rejects authenticated ${name} mismatch`, () => {
    const { payload, expected } = fixture();
    payload[name] = 'different';
    assert.equal(accept(payload, expected).reason, 'BINDING_MISMATCH');
    assert.equal(expected.consumed, false);
  });
}
test('wrong key, altered bytes and malformed MAC rejected', () => {
  const { payload, expected } = fixture();
  assert.equal(accept(payload, expected, 1500, Buffer.alloc(32, 8)).reason, 'AUTHENTICATION');
  const text = JSON.stringify(payload);
  const mac = createHmac('sha256', key).update('stage4b-synthetic-result-v1\n').update(text).digest('hex');
  assert.equal(acceptSyntheticResult(text + ' ', mac, key, expected, 1500).reason, 'AUTHENTICATION');
  assert.equal(acceptSyntheticResult(text, 'bad', key, expected, 1500).reason, 'AUTHENTICATION');
});
test('late results and invalid clocks rejected', () => {
  for (const now of [999, 2000, NaN]) {
    const { payload, expected } = fixture();
    assert.equal(accept(payload, expected, now).reason, 'STALE');
  }
  for (const completedAt of [999, 1501, 2000]) {
    const { payload, expected } = fixture();
    payload.completedAt = completedAt;
    assert.equal(accept(payload, expected).reason, 'STALE');
  }
});
test('cancelled, timed-out and already completed attempts rejected', () => {
  for (const state of ['cancelled', 'timed_out', 'succeeded']) {
    const { payload, expected } = fixture();
    expected.state = state;
    assert.equal(accept(payload, expected).reason, 'INACTIVE_ATTEMPT');
  }
});
test('errors never accepted as successful results', () => {
  const { payload, expected } = fixture();
  payload.status = 'runtime_failed';
  assert.equal(accept(payload, expected).reason, 'UNSUCCESSFUL');
});
test('invalid, excessive and ambiguous payloads rejected', () => {
  const { payload, expected } = fixture();
  assert.equal(accept('{', expected).reason, 'INVALID_JSON');
  assert.equal(accept('x'.repeat(8193), expected).reason, 'PAYLOAD_SIZE');
  assert.equal(accept({ ...payload, extra: true }, expected).reason, 'CONTRACT');
  const duplicate = JSON.stringify(payload).replace('"status":"succeeded"', '"status":"runtime_failed","status":"succeeded"');
  assert.equal(accept(duplicate, expected).reason, 'NONCANONICAL_PAYLOAD');
});
test('invalid outputs rejected without consuming attempt', () => {
  for (const output of [null, [], { value: '42' }, { value: 1.5 }, { value: 42, extra: true }]) {
    const { payload, expected } = fixture();
    payload.output = output;
    assert.equal(accept(payload, expected).reason, 'OUTPUT_INVALID');
    assert.equal(expected.consumed, false);
  }
});
