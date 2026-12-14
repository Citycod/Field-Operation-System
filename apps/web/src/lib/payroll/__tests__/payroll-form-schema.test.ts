import { describe, expect, it } from 'vitest';
import { evaluateSchemaCalculations, validatePublishableSchema } from '@field/form-engine';
import { buildPayrollInputSchema } from '../payroll-form-schema';
import { provisionPayrollInputForm } from '../provision-payroll-form';
import type { FormService } from '../../services/form-service';
import type { PayrollService } from '../../services/payroll-service';
import { vi } from 'vitest';

const policy = { id: 'synthetic-test-only', scale: 2, significantDigits: 20,
  rounding: 'half-even' as const, roundingStage: 'result' as const };
const schema = buildPayrollInputSchema('payroll_input_test', policy);

describe('payroll input form schema', () => {
  it('is publishable, one employee per submission, with no rates or salary defaults', () => {
    expect(validatePublishableSchema(schema).errors).toEqual([]);
    const fields = schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : []);
    expect(fields.filter(field => field.key === 'employee_membership_id')).toHaveLength(1);
    expect(fields.filter(field => field.key.includes('rate') || field.key === 'tax_threshold')
      .every(field => field.required && field.defaultValue === undefined)).toBe(true);
    expect(schema.workflow).toBeNull();
  });
  it.each([
    ['400', '40.00', '20.00', '340.00'],
    ['1100', '170.00', '55.00', '875.00'],
    ['10000', '1950.00', '500.00', '7550.00'],
  ])('reconciles synthetic gross %s against hand calculations', (gross, tax, pension, net) => {
    const result = evaluateSchemaCalculations(schema, { fields: {
      base_pay: gross, allowances: '0', bonus: '0', tax_threshold: '500',
      tax_rate_low: '10', tax_rate_high: '20', pension_rate: '5', other_deductions: '0',
    } });
    expect(result.errors).toEqual([]);
    expect(result.fields.gross_pay).toBe(`${gross}.00`);
    expect(result.fields.tax_preview).toBe(tax);
    expect(result.fields.pension_preview).toBe(pension);
    expect(result.fields.net_pay_preview).toBe(net);
  });
  it('fails closed and clears an obsolete net when a required monetary input is missing', () => {
    const result = evaluateSchemaCalculations(schema, { fields: {
      base_pay: '100', allowances: '0', bonus: '0', tax_threshold: '50',
      tax_rate_low: '10', tax_rate_high: '20', pension_rate: '5',
      net_pay_preview: '999.00',
    } });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.fields.net_pay_preview).toBeNull();
  });
  it('authorizes, saves and publishes through the existing FormService', async () => {
    const assertManage = vi.fn().mockResolvedValue(undefined);
    const createForm = vi.fn().mockResolvedValue({ form: { id: 'form-1' }, version: { id: 'version-1' } });
    const saveDraft = vi.fn().mockResolvedValue(undefined);
    const publishForm = vi.fn().mockResolvedValue(undefined);
    const result = await provisionPayrollInputForm({ actorId: 'admin-1', organizationId: 'org-1', policy,
      payroll: { assertManage } as unknown as PayrollService,
      forms: { createForm, saveDraft, publishForm } as unknown as FormService });
    expect(assertManage).toHaveBeenCalledWith('admin-1', 'org-1');
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ formId: 'form-1', versionId: 'version-1', schema: expect.objectContaining({ schemaVersion: 1 }) }));
    expect(publishForm).toHaveBeenCalledWith(expect.objectContaining({ formId: 'form-1', versionId: 'version-1' }));
    expect(result.formId).toBe('form-1');
  });
});
