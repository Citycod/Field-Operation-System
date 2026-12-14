import { describe, expect, it } from 'vitest';
import { MINIMAL_VALID_SCHEMA } from '../fixtures';
import type { FormulaPinSet, FormulaVersionSnapshot } from '../schema/reusable-formulas';
import { evaluatePinnedFormula, validateFormulaPinSet } from '../rules/reusable-formulas';
import { evaluateSchemaCalculations } from '../rules/schema-calculations';
import { validatePublishableSchema } from '../validation/publish-validator';

const policy = { id: 'test-only', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } as const;
const percent: FormulaVersionSnapshot = { id: 'percent-v1', formulaId: 'percent', version: 1, engineVersion: 'expression-v2', expression: 'amount * rate / 100', parameters: [{ key: 'amount', type: 'decimal', required: true }, { key: 'rate', type: 'decimal', required: true }], output: { type: 'decimal', policy, roundingScope: 'form-result' }, dependencies: [], contentHash: 'test-percent-v1' };
const total: FormulaVersionSnapshot = { id: 'total-v1', formulaId: 'total', version: 1, engineVersion: 'expression-v2', expression: 'base + fee', parameters: [{ key: 'base', type: 'decimal', required: true }], output: { type: 'decimal', policy, roundingScope: 'form-result' }, dependencies: [{ alias: 'fee', formulaVersionId: 'percent-v1', inputs: { amount: { kind: 'reference', ref: 'base' }, rate: { kind: 'constant', value: '1' } } }], contentHash: 'test-total-v1' };
const pin: FormulaPinSet = { rootVersionId: 'total-v1', versions: [total, percent] };

describe('reusable expression formula closure', () => {
  it('evaluates a pinned nested version with exact decimals and field bindings', () => {
    expect(evaluatePinnedFormula(pin, { base: { kind: 'reference', ref: 'fields.basic' } }, ref => ref === 'fields.basic' ? '100.10' : undefined)).toBe('101.10');
    const schema = structuredClone(MINIMAL_VALID_SCHEMA);
    schema.header.sections.push({ id: 'pay', key: 'pay', title: 'Pay', order: 0, fields: [
      { id: 'basic', key: 'basic', label: 'Basic', order: 0, type: 'currency' },
      { id: 'total', key: 'total', label: 'Total', order: 1, type: 'calculated', calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable', formulaVersionId: 'total-v1', inputs: { base: { kind: 'reference', ref: 'fields.basic' } }, policy } } },
    ] });
    schema.formulaPins = [pin];
    const result = evaluateSchemaCalculations(schema, { fields: { basic: '100.10', total: '999' } });
    expect(result.errors).toEqual([]);
    expect(result.fields.total).toBe('101.10');
    expect(validatePublishableSchema(schema).errors.some(issue => issue.code === 'REUSABLE_FORMULA_UNVERIFIED')).toBe(true);
    expect(validatePublishableSchema(schema, { verifiedFormulaPins: true }).errors.some(issue => issue.code === 'REUSABLE_FORMULA_UNVERIFIED')).toBe(false);
  });
  it('rejects missing pinned versions, cycles and extra closure entries', () => {
    expect(() => validateFormulaPinSet({ rootVersionId: 'total-v1', versions: [total] })).toThrow(/missing/i);
    expect(() => validateFormulaPinSet({ rootVersionId: 'total-v1', versions: [{ ...total, dependencies: [{ alias: 'fee', formulaVersionId: 'total-v1', inputs: { base: { kind: 'reference', ref: 'base' } } }] }] })).toThrow(/circular/i);
    expect(() => validateFormulaPinSet({ rootVersionId: 'percent-v1', versions: [percent, total] })).toThrow(/unrelated/i);
  });
  it('requires declared typed bindings and rejects binary floating point', () => {
    expect(() => evaluatePinnedFormula(pin, {}, () => '1')).toThrow(/required/i);
    expect(() => evaluatePinnedFormula(pin, { base: { kind: 'constant', value: '1e3' } }, () => undefined)).toThrow(/decimal string/i);
    expect(() => evaluatePinnedFormula(pin, { base: { kind: 'reference', ref: 'fields.basic' } }, () => 0.1)).toThrow(/decimal string/i);
  });
  it('calculates grid rows independently and enforces the declared rounding scope', () => {
    const rowVersion = { ...percent, id: 'percent-row-v1', output: { ...percent.output, roundingScope: 'per-row' as const } };
    const rowPin = { rootVersionId: rowVersion.id, versions: [rowVersion] };
    const schema = structuredClone(MINIMAL_VALID_SCHEMA);
    schema.tabs.push({ id: 'lines', key: 'lines', title: 'Lines', type: 'details', order: 0,
      configuration: { columns: [
        { id: 'amount', key: 'amount', label: 'Amount', type: 'currency', order: 0 },
        { id: 'fee', key: 'fee', label: 'Fee', type: 'calculated', order: 1,
          calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable',
            formulaVersionId: rowVersion.id, inputs: { amount: { kind: 'reference', ref: 'row.amount' }, rate: { kind: 'constant', value: '5' } }, policy } } },
      ] } });
    schema.formulaPins = [rowPin];
    const calculated = evaluateSchemaCalculations(schema, { fields: {}, details: { lines: [
      { id: 'one', values: { amount: '0.10', fee: '999' } }, { id: 'two', values: { amount: '0.20', fee: '999' } },
    ] } });
    expect(calculated.errors).toEqual([]);
    expect(calculated.details.lines.map(row => row.values.fee)).toEqual(['0.00', '0.01']);
    schema.formulaPins = [{ rootVersionId: percent.id, versions: [percent] }];
    const grid = schema.tabs.find(tab => tab.id === 'lines'); if (grid?.type !== 'details') throw Error();
    const fee = grid.configuration.columns[1];
    fee.calculationConfig!.execution = { ...fee.calculationConfig!.execution!, formulaVersionId: percent.id } as typeof fee.calculationConfig.execution;
    const wrong = evaluateSchemaCalculations(schema, { fields: {}, details: { lines: [{ id: 'one', values: { amount: '1' } }] } });
    expect(wrong.errors.some(issue => issue.code === 'POLICY')).toBe(true);
    expect(wrong.details.lines[0].values.fee).toBeNull();
  });
  it('rejects incompatible nested input types before publication', () => {
    const bad = { ...total, parameters: [{ key: 'base', type: 'string' as const, required: true }] };
    expect(() => validateFormulaPinSet({ rootVersionId: total.id, versions: [bad, percent] })).toThrow(/incompatible type/i);
  });
});
