import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import { createRequire } from 'node:module';

const decimalUrl = new URL('./decimal.js', import.meta.url);
const decimalSource = (() => {
  try { return readFileSync(decimalUrl, 'utf8'); }
  catch { return readFileSync(createRequire(import.meta.url).resolve('decimal.js'), 'utf8'); }
})();

// Trusted decimal helpers are installed inside QuickJS. They receive only the
// declared JSON inputs and never expose a host callback or Node capability.
const easySource = `(() => {
  const numeric = value => (typeof value === 'string' && /^[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)$/.test(value)) || value instanceof Decimal;
  const dec = value => {
    if (!numeric(value)) throw new Error('A money calculation needs a decimal value. Check the input and its type.');
    return new Decimal(value);
  };
  const binary = method => (a, b) => dec(a)[method](dec(b)).toString();
  const compare = method => (a, b) => numeric(a) && numeric(b) ? dec(a)[method](dec(b)) :
    (method === 'eq' ? a === b : method === 'neq' ? a !== b : (() => { throw new Error('Comparisons need values of the same type.'); })());
  const percent = (amount, rate) => dec(amount).times(dec(rate)).div(100).toString();
  const helpers = Object.freeze({
    literal: value => dec(value).toString(), result: value => value instanceof Decimal ? value.toString() : value,
    plus: (a, b) => numeric(a) && numeric(b) ? binary('plus')(a, b) : String(a) + String(b),
    minus: binary('minus'), times: binary('times'), div: binary('div'), mod: binary('mod'),
    neg: value => dec(value).negated().toString(),
    gt: compare('gt'), gte: compare('gte'), lt: compare('lt'), lte: compare('lte'),
    eq: compare('eq'), neq: compare('neq'),
    percent,
    min: (...values) => Decimal.min(...values.map(dec)).toString(),
    max: (...values) => Decimal.max(...values.map(dec)).toString(),
    round: (value, places) => dec(value).toFixed(Number(dec(places).toString()), Decimal.ROUND_HALF_UP),
    sum: list => { if (!Array.isArray(list)) throw new Error('sum needs a list.'); return list.reduce((total, value) => total.plus(dec(value)), new Decimal(0)).toString(); },
    between: (value, low, high) => dec(value).gte(dec(low)) && dec(value).lte(dec(high)),
    ifBlank: (value, fallback) => value === undefined || value === null || value === '' ? fallback : value,
    bands: (amount, table) => {
      if (!Array.isArray(table) || !table.length) throw new Error('Add at least one tax band.');
      let previous = new Decimal(0), due = new Decimal(0), remaining = dec(amount);
      for (const row of table) {
        const ceiling = row.upTo === null || row.upTo === undefined || row.upTo === '' ? null : dec(row.upTo);
        if (ceiling && ceiling.lt(previous)) throw new Error('Tax band ceilings must increase.');
        const width = ceiling ? Decimal.min(Decimal.max(ceiling.minus(previous), 0), remaining) : remaining;
        due = due.plus(width.times(dec(row.rate)).div(100));
        remaining = remaining.minus(width);
        if (ceiling) previous = ceiling;
        if (remaining.lte(0)) break;
      }
      if (remaining.gt(0)) throw new Error('Tax bands do not cover this amount. Add a final open-ended band.');
      return due.toString();
    },
  });
  Object.defineProperty(globalThis, '__easy', { value: helpers, writable: false, configurable: false });
  for (const key of ['percent', 'min', 'max', 'round', 'sum', 'between', 'bands', 'ifBlank'])
    Object.defineProperty(globalThis, key, { value: helpers[key], writable: false, configurable: false });
})();`;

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
    unwrap(context, context.evalCode(easySource, 'easy-decimal trusted runtime helpers'));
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
