import { describe, expect, it } from 'vitest';
import { compileEasyCode, detectEasyInputs } from '../easy-code';
import { executeCustomCode } from '../custom-code-service';

describe('Easy code decimal compilation', () => {
  const run = async (source: string, inputs: Record<string, unknown>, names = Object.keys(inputs)) =>
    (await executeCustomCode(compileEasyCode(source, 'javascript', names), 'javascript', inputs, 'decimal')).value;

  it('adds decimal tenths exactly and handles large amounts', async () => {
    expect(await run('return a + b;', { a: '0.1', b: '0.2' })).toBe('0.3');
    expect(await run('return amount + 0.01;', { amount: '900000000000000.09' })).toBe('900000000000000.1');
  });

  it('handles nested conditions and local variables with exact arithmetic', async () => {
    const source = 'const gross = basic + housing + transport; let tax = 0; if (gross > 800000) { if (gross > 1000000) { tax = percent(gross - 800000, 15); } else { tax = percent(gross - 800000, 10); } } return tax;';
    expect(await run(source, { basic: '900000', housing: '100000', transport: '50000' })).toBe('37500');
  });

  it('supports helpers, progressive bands and intentional defaults', async () => {
    expect(await run('return bands(income, [{upTo:1000, rate:0},{upTo:null, rate:10}]);', { income: '1500' })).toBe('50');
    expect(await run('return percent(sum([a,b]), rate);', { a: '0.1', b: '0.2', rate: '10' })).toBe('0.03');
    expect(await run('return ifBlank(optional, 0) + 0.2;', { optional: '' })).toBe('0.2');
    expect(await run('return max(min(a,b), round(c, 2));', { a: '3', b: '2', c: '1.255' })).toBe('2');
    expect((await executeCustomCode(compileEasyCode('return between(x, 1, 3);', 'javascript', ['x']), 'javascript', { x: '2' }, 'boolean')).value).toBe(true);
  });

  it('detects missing names and suggests editable types', () => {
    const detected = detectEasyInputs('const total = basic + housing; if (eligible) { return label + " approved"; } return total;', 'javascript');
    expect(detected.inputs).toEqual([{ key: 'basic', type: 'decimal' }, { key: 'housing', type: 'decimal' },
      { key: 'eligible', type: 'boolean' }, { key: 'label', type: 'string' }]);
    expect(() => compileEasyCode('return basic + housing;', 'javascript', ['basic'])).toThrow('housing is not defined. Add it as an input?');
    expect(() => compileEasyCode('return amount ** 2;', 'javascript', ['amount'])).toThrow(/Line 1: This operator/);
  });

  it('preserves safe text concatenation and supports TypeScript syntax', async () => {
    const compiled = compileEasyCode('const total: string = amount + 0.2; return total;', 'typescript', ['amount']);
    expect((await executeCustomCode(compiled, 'typescript', { amount: '0.1' }, 'decimal')).value).toBe('0.3');
    expect((await executeCustomCode(compileEasyCode('return label + " approved";', 'javascript', ['label']), 'javascript', { label: 'Expense' }, 'string')).value).toBe('Expense approved');
  });
});
