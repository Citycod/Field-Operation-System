import { describe, expect, it } from 'vitest';
import { compileCustomCode, executeCustomCode } from '../custom-code-service';

describe('isolated custom calculation code', () => {
  it('runs JavaScript with JSON inputs and Decimal arithmetic', async () => {
    const result = await executeCustomCode('function calculate(input) { return new Decimal(input.amount).plus(input.fee).toString(); }', 'javascript', { amount: '0.1', fee: '0.2' });
    expect(result.value).toBe('0.3');
  });

  it('compiles and runs TypeScript', async () => {
    const source = 'function calculate(input: { amount: string }): string { return new Decimal(input.amount).times("2").toString(); }';
    expect((await executeCustomCode(source, 'typescript', { amount: '10.25' })).value).toBe('20.5');
  });

  it('runs configurable payroll tax logic using explicit inputs', async () => {
    const source = 'function calculate(i) { const taxable = new Decimal(i.gross).minus(i.threshold); return taxable.gt(0) ? taxable.times(i.rate).div(100).toDecimalPlaces(2).toFixed(2) : "0.00"; }';
    expect((await executeCustomCode(source, 'javascript', { gross: '1000', threshold: '400', rate: '7.5' })).value).toBe('45.00');
  });

  it('requires financial outputs to remain plain decimal strings', async () => {
    await expect(executeCustomCode('function calculate(i) { return Number(i.amount) * 2; }', 'javascript', { amount: '0.1' }, 'decimal')).rejects.toThrow(/decimal string/i);
    await expect(executeCustomCode('function calculate(i) { return new Decimal(i.amount).times(2).toString(); }', 'javascript', { amount: '0.1' }, 'decimal')).resolves.toMatchObject({ value: '0.2' });
  });

  it('interrupts infinite loops', async () => {
    await expect(executeCustomCode('function calculate() { while (true) {} }', 'javascript', {})).rejects.toThrow(/execution limit|interrupted/i);
  }, 5000);

  it('rejects memory exhaustion', async () => {
    await expect(executeCustomCode('function calculate() { return new Uint8Array(128 * 1024 * 1024).byteLength; }', 'javascript', {})).rejects.toThrow(/memory|alloc|out of memory/i);
  }, 5000);

  it('does not expose process.env', async () => {
    await expect(executeCustomCode('function calculate() { return process.env; }', 'javascript', {})).rejects.toThrow(/process|undefined|TypeError/i);
  });

  it('disables eval and the Function constructor', async () => {
    await expect(executeCustomCode('function calculate() { return ({}).constructor.constructor("return 1")(); }', 'javascript', {})).rejects.toThrow(/eval|disabled|not supported|function/i);
  });

  it('rejects module imports at save time', () => {
    expect(() => compileCustomCode('import fs from "node:fs"; function calculate() {}', 'typescript')).toThrow(/imports/);
  });
});
