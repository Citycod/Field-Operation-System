import { describe, expect, it } from 'vitest';
import { evaluateSchemaCalculations } from '../rules/schema-calculations';
import { calculateGridTotals, calculateDebitCreditTotals } from '../rules/grid-totals';
import { MINIMAL_VALID_SCHEMA } from '../fixtures/minimal-valid-schema';
import type { FieldDefinition } from '../schema/fields';
import type { DetailsTabDefinition } from '../schema/tabs';

describe('document grid totals', () => {
  it('uses decimal-safe calculated columns and four item totals', () => {
    const schema = structuredClone(MINIMAL_VALID_SCHEMA);
    const policy = { id: 'test-only', scale: 2, significantDigits: 30, rounding: 'half-up' as const, roundingStage: 'result' as const };
    const calc = (key: string, formula: string): FieldDefinition => ({ id: `field-${key}`, key, label: key, type: 'calculated', order: 0,
      calculationConfig: { operation: 'custom', formula, execution: { version: 2, language: 'expression', policy } } });
    const sum = (key: string, source: string): FieldDefinition => ({ ...calc(key, ''), calculationConfig: { operation: 'sum', source, execution: { version: 2, language: 'expression', policy } } });
    schema.header.sections = [{ id: 'summary', key: 'summary', title: 'Summary', order: 0, fields: [sum('subtotal', 'items.amount'), sum('tax', 'items.tax_amount'), calc('grand', 'fields.subtotal + fields.tax')] }];
    const tab: DetailsTabDefinition = { id: 'items-tab', key: 'items', title: 'Items', type: 'details', order: 0,
      configuration: { allowAdd: true, allowEdit: true, columns: [
        { id: 'qty', key: 'qty', label: 'Quantity', type: 'number', order: 0 },
        { id: 'price', key: 'price', label: 'Price', type: 'currency', order: 1 },
        { id: 'rate', key: 'rate', label: 'Tax %', type: 'number', order: 2 },
        { ...calc('amount', 'row.qty * row.price'), order: 3 },
        { ...calc('tax_amount', 'row.amount * row.rate / 100'), order: 4 },
      ], totals: { subtotalFieldKey: 'subtotal', taxFieldKey: 'tax', grandTotalFieldKey: 'grand' } } };
    schema.tabs = [tab];
    const result = evaluateSchemaCalculations(schema, { fields: {}, details: { items: [
      { id: '1', values: { qty: '1', price: '0.1', rate: '0' } },
      { id: '2', values: { qty: '1', price: '0.2', rate: '0' } },
      { id: '3', values: { qty: '2', price: '10', rate: '5' } },
      { id: '4', values: { qty: '1', price: '1', rate: '10' } },
    ] } });
    expect(result.errors).toEqual([]);
    expect(result.details.items.map(row => row.values.amount)).toEqual(['0.10', '0.20', '20.00', '1.00']);
    expect(result.fields).toMatchObject({ subtotal: '21.30', tax: '1.10', grand: '22.40' });
    expect(calculateGridTotals(tab, result.details.items, result.fields)).toEqual({ subtotal: '21.3', tax: '1.1', grandTotal: '22.4' });
  });
  it('sums accounting debit and credit lines without floating point', () => {
    const tab: DetailsTabDefinition = { id: 'ledger', key: 'ledger', title: 'Journal lines', type: 'details', order: 0,
      configuration: { columns: [{ id: 'debit', key: 'debit', label: 'Debit', type: 'currency', order: 0 },
        { id: 'credit', key: 'credit', label: 'Credit', type: 'currency', order: 1 }] } };
    expect(calculateDebitCreditTotals(tab, [{ values: { debit: '0.1', credit: '0.3' } },
      { values: { debit: '0.2', credit: '' } }])).toEqual({ debit: '0.3', credit: '0.3' });
  });
});
