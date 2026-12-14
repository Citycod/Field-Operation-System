import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MINIMAL_VALID_SCHEMA, type FormSchemaV1, type RuleDefinition } from '@field/form-engine';
import * as engine from '@field/form-engine';
import { FormRenderer } from '../form-renderer';
import { evaluateRendererCalculations } from '../calculation-state';
import { allFields, columnField } from '../model';

afterEach(cleanup);
const policy = { id: 'regression-only', scale: 2, significantDigits: 40, rounding: 'half-even' as const, roundingStage: 'result' as const };
const rule = (id: string, source: string, target: string, value: number, threshold = 0): RuleDefinition => ({
  id, key: id, name: id,
  conditions: [{ fieldId: `f_${source}`, operator: 'greaterThan', value: threshold }],
  actions: [{ targetFieldId: `f_${target}`, action: 'setValue', value }],
});
function fixture(rules: RuleDefinition[], formula = 'amount * rate'): FormSchemaV1 {
  const schema = structuredClone(MINIMAL_VALID_SCHEMA);
  schema.header.sections = [{ id: 'main', key: 'main', title: 'Main', order: 0, fields: [
    ...['trigger', 'amount', 'rate'].map((key, order) => ({ id: `f_${key}`, key, label: key, type: 'number' as const, order })),
    { id: 'f_total', key: 'total', label: 'total', type: 'calculated', order: 3, calculationConfig: { operation: 'custom', formula, execution: { version: 2, language: 'expression', policy } } },
    { id: 'f_note', key: 'note', label: 'note', type: 'text', order: 4 },
  ] }];
  schema.tabs = []; schema.rules = rules; schema.workflow = null; schema.listView.columns = [];
  return schema;
}
const input = (trigger = 1) => ({ fields: { trigger, amount: 1, rate: 2, total: '999' }, details: {}, notes: {}, documents: {} });
const displayed = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe('rule/calculation ordering regressions', () => {
  it('V-01 calculates and submits the same effective inputs without render-time updates', () => {
    const onPreview = vi.fn(), onChange = vi.fn();
    render(<FormRenderer schema={fixture([rule('set_amount', 'trigger', 'amount', 3)])} mode="preview" initialValue={input()} onPreview={onPreview} onChange={onChange} />);
    expect(displayed('amount')).toBe('3');
    expect(displayed('total')).toBe('6.00');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
    expect(onPreview.mock.lastCall?.[0].fields).toMatchObject({ amount: 3, total: '6.00' });
  });
  it('settles reversed input cascades and preserves later-rule priority', () => {
    render(<FormRenderer schema={fixture([
      rule('set_rate', 'amount', 'rate', 4, 2),
      rule('earlier_amount', 'trigger', 'amount', 5),
      rule('later_amount', 'trigger', 'amount', 3),
      { ...rule('disabled_amount', 'trigger', 'amount', 777), enabled: false },
    ])} initialValue={input()} />);
    expect(displayed('amount')).toBe('3'); expect(displayed('rate')).toBe('4'); expect(displayed('total')).toBe('12.00');
  });
  it('settles calculated-condition cascades before conditional validation', () => {
    const schema = fixture([rule('calculated_rate', 'total', 'rate', 4, 5), rule('set_amount', 'trigger', 'amount', 3)]);
    schema.rules.push({ id: 'require_note', key: 'require_note', name: 'Require note', conditions: [{ fieldId: 'f_total', operator: 'greaterThan', value: 10 }], actions: [{ targetFieldId: 'f_note', action: 'require' }] });
    const onPreview = vi.fn();
    render(<FormRenderer schema={schema} mode="preview" initialValue={input()} onPreview={onPreview} />);
    expect(displayed('total')).toBe('12.00');
    fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
    expect(onPreview).not.toHaveBeenCalled();
    expect(screen.getAllByText('This field is required.').length).toBeGreaterThan(0);
  });
  it('re-evaluates controlled inputs when an applicable rule stops matching', () => {
    const schema = fixture([rule('set_amount', 'trigger', 'amount', 3)]);
    const view = render(<FormRenderer schema={schema} value={input()} />);
    expect(displayed('total')).toBe('6.00');
    view.rerender(<FormRenderer schema={schema} value={input(0)} />);
    expect(displayed('amount')).toBe('1'); expect(displayed('total')).toBe('2.00');
  });
  it('clears stale results and blocks preview when setValue makes a calculation fail', () => {
    const schema = fixture([rule('zero_amount', 'trigger', 'amount', 0)], 'rate / amount');
    const onPreview = vi.fn();
    render(<FormRenderer schema={schema} mode="preview" initialValue={input()} onPreview={onPreview} />);
    expect(displayed('amount')).toBe('0'); expect(displayed('total')).toBe('');
    fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
    expect(onPreview).not.toHaveBeenCalled();
    expect(screen.getAllByText(/Division by zero/).length).toBeGreaterThan(0);
  });
  it('rejects oscillating calculation/rule feedback instead of exposing partial success', () => {
    const low = rule('low', 'total', 'amount', 2, 3);
    low.conditions[0].operator = 'lessThan';
    const schema = fixture([low, rule('high', 'total', 'amount', 1, 3)]);
    const onPreview = vi.fn();
    render(<FormRenderer schema={schema} mode="preview" initialValue={input()} onPreview={onPreview} />);
    expect(displayed('total')).toBe('');
    expect(screen.getAllByText(/did not stabilize/).length).toBeGreaterThan(0);
    fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
    expect(onPreview).not.toHaveBeenCalled();
  });
  it('never applies setValue to a calculated output', () => {
    render(<FormRenderer schema={fixture([rule('tamper_total', 'trigger', 'total', 777)])} initialValue={input()} />);
    expect(displayed('total')).toBe('2.00');
  });
  it('recomputes independent grid rows and aggregates from the rule-adjusted form input', () => {
    const schema = fixture([rule('set_amount', 'trigger', 'amount', 3)]);
    schema.header.sections[0].fields.push({ id: 'f_sum', key: 'sum', label: 'sum', type: 'calculated', order: 5, calculationConfig: { operation: 'sum', source: 'items.line', execution: { version: 2, language: 'expression', policy } } });
    schema.tabs = [{ id: 'items', key: 'items', title: 'Items', type: 'details', order: 0, configuration: { allowAdd: true, allowEdit: true, allowDelete: true, columns: [
      { id: 'qty', key: 'qty', label: 'Quantity', type: 'number', order: 0 },
      { id: 'line', key: 'line', label: 'Line', type: 'calculated', order: 1, calculationConfig: { operation: 'custom', formula: 'row.qty * fields.amount', execution: { version: 2, language: 'expression', policy } } },
    ] } }];
    const value = { ...input(), details: { items: [{ id: 'a', values: { qty: '1', line: '999' } }, { id: 'b', values: { qty: '2', line: '999' } }] } };
    render(<FormRenderer schema={schema} initialValue={value} />);
    expect(screen.getAllByLabelText('Line').map(el => (el as HTMLInputElement).value)).toEqual(['3.00', '6.00']);
    expect(displayed('sum')).toBe('9.00');
    const low = rule('low', 'total', 'amount', 2, 3); low.conditions[0].operator = 'lessThan';
    schema.rules = [low, rule('high', 'total', 'amount', 1, 3)];
    const result = evaluateRendererCalculations(schema, value, [...allFields(schema), ...schema.tabs[0].configuration.columns.map(columnField)]);
    expect(result.calculations.errors.some(e => e.code === 'UNSTABLE_RULE_CALCULATION')).toBe(true);
    expect(result.calculations.details.items.map(row => row.values.line)).toEqual([null, null]);
    expect(result.calculations.fields.sum).toBeNull();
  });
  it('calculates once for unchanged inputs or a simple input-only setValue', () => {
    const calculate = vi.spyOn(engine, 'evaluateSchemaCalculations');
    for (const rules of [[], [rule('set_amount', 'trigger', 'amount', 3)]]) {
      const schema = fixture(rules);
      const result = evaluateRendererCalculations(schema, input(), allFields(schema));
      expect(result.calculations.errors).toEqual([]);
    }
    expect(calculate).toHaveBeenCalledTimes(2);
    render(<FormRenderer schema={fixture([])} initialValue={input()} />);
    expect(calculate).toHaveBeenCalledTimes(3);
    fireEvent.submit(screen.getByLabelText('amount').closest('form')!);
    expect(calculate).toHaveBeenCalledTimes(3);
  });
  it('keeps supplied ID aliases consistent when setValue changes their canonical input', () => {
    const schema = fixture([rule('set_amount', 'trigger', 'amount', 3), rule('set_rate', 'amount', 'rate', 4, 2)]);
    const value = input();
    render(<FormRenderer schema={schema} initialValue={{ ...value, fields: { ...value.fields, f_amount: 1, f_total: '999' } }} />);
    expect(displayed('amount')).toBe('3');
    expect(displayed('rate')).toBe('4');
    expect(displayed('total')).toBe('12.00');
  });
});
