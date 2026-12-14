// Synthetic protocol experiment only. Not imported by the application or a deployed broker.
// HMAC proves possession of the key, never calculation correctness or hardware attestation.
import { createHmac, timingSafeEqual } from 'node:crypto';

const domain = 'stage4b-synthetic-result-v1\n';
const bindingKeys = [
  'environmentId', 'tenantId', 'executionId', 'attemptId', 'nonce',
  'inputRevision', 'artifactSha256', 'runtimeManifestSha256',
];
const payloadKeys = [...bindingKeys, 'completedAt', 'status', 'output'];
const maxBytes = 8192; // Local fixture bound, not an approved platform limit.
const reject = reason => ({ accepted: false, reason });

export function acceptSyntheticResult(payloadText, macHex, key, expected, now) {
  if (typeof payloadText !== 'string' || Buffer.byteLength(payloadText) > maxBytes) {
    return reject('PAYLOAD_SIZE');
  }
  if (!Buffer.isBuffer(key) || key.length < 32 || typeof macHex !== 'string' ||
      !/^[a-f0-9]{64}$/.test(macHex)) return reject('AUTHENTICATION');
  const mac = createHmac('sha256', key).update(domain).update(payloadText).digest();
  if (!timingSafeEqual(mac, Buffer.from(macHex, 'hex'))) return reject('AUTHENTICATION');
  if (expected.state !== 'running' || expected.consumed) return reject('INACTIVE_ATTEMPT');
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expected.startedAt) ||
      !Number.isSafeInteger(expected.deadline) || expected.deadline < expected.startedAt ||
      now < expected.startedAt || now >= expected.deadline) return reject('STALE');
  let payload;
  try { payload = JSON.parse(payloadText); } catch { return reject('INVALID_JSON'); }
  if (!payload || Array.isArray(payload) || typeof payload !== 'object' ||
      Object.keys(payload).length !== payloadKeys.length ||
      payloadKeys.some(name => !Object.hasOwn(payload, name))) return reject('CONTRACT');
  // This deliberately narrow fixture format rejects duplicate keys, whitespace variants and
  // alternate escaping by requiring one exact JSON representation; it is not the production wire API.
  if (JSON.stringify(payload) !== payloadText) return reject('NONCANONICAL_PAYLOAD');
  for (const name of bindingKeys) {
    if (typeof expected[name] !== 'string' || !expected[name] ||
        payload[name] !== expected[name]) return reject('BINDING_MISMATCH');
  }
  if (!Number.isSafeInteger(payload.completedAt) || payload.completedAt < expected.startedAt ||
      payload.completedAt > now || payload.completedAt >= expected.deadline) return reject('STALE');
  if (payload.status !== 'succeeded') return reject('UNSUCCESSFUL');
  // Synthetic integer arithmetic only; financial output/decimal parity is NOT tested here.
  if (!payload.output || Array.isArray(payload.output) ||
      Object.keys(payload.output).length !== 1 ||
      !Number.isSafeInteger(payload.output.value)) return reject('OUTPUT_INVALID');
  expected.consumed = true;
  return { accepted: true, output: payload.output };
}
