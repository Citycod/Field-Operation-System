import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import { createRequire } from 'node:module';

const decimalUrl = new URL('./decimal.js', import.meta.url);
const decimalSource = (() => {
  try { return readFileSync(decimalUrl, 'utf8'); }
  catch { return readFileSync(createRequire(import.meta.url).resolve('decimal.js'), 'utf8'); }
})();

function unwrap(context, result) {
  if (result.error) {
    const message = context.dump(result.error);
    result.error.dispose();
    throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
  }
  const value = context.dump(result.value);
  result.value.dispose();
  return value;
}

try {
  const QuickJS = await getQuickJS();
  const runtime = QuickJS.newRuntime({
    memoryLimitBytes: workerData.memoryLimitBytes,
    maxStackSizeBytes: 512 * 1024,
    interruptHandler: shouldInterruptAfterDeadline(Date.now() + 850),
  });
  const context = runtime.newContext();
  try {
    unwrap(context, context.evalCode(decimalSource, 'decimal.js trusted runtime library'));
    if (workerData.policy) {
      const mode = { 'half-up': 4, 'half-even': 6, down: 1, floor: 3, ceil: 2 }[workerData.policy.rounding];
      if (!Number.isInteger(workerData.policy.significantDigits) || mode === undefined) throw new Error('Invalid decimal policy.');
      unwrap(context, context.evalCode(`Decimal.set({ precision: ${workerData.policy.significantDigits}, rounding: ${mode} });`));
    }
    unwrap(context, context.evalCode('Object.prototype.constructor = undefined; Function.prototype.constructor = undefined; globalThis.eval = undefined; globalThis.Function = undefined; globalThis.process = undefined; globalThis.require = undefined; globalThis.fetch = undefined; globalThis.XMLHttpRequest = undefined; globalThis.WebSocket = undefined;'));
    unwrap(context, context.evalCode(`globalThis.__input = JSON.parse(${JSON.stringify(workerData.input)});`));
    unwrap(context, context.evalCode(workerData.code, 'user-calculation.js'));
    const serialized = unwrap(context, context.evalCode('JSON.stringify(calculate(__input))'));
    if (typeof serialized !== 'string') throw new Error('Custom code returned a value that cannot be represented as JSON.');
    parentPort.postMessage({ ok: true, value: JSON.parse(serialized) });
  } finally {
    context.dispose();
    runtime.dispose();
  }
} catch (error) {
  parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : 'Custom code failed.' });
}
