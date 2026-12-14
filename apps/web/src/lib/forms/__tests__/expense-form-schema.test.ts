import { describe, expect, it } from 'vitest';
import { evaluateWorkflowStart, validatePublishableSchema } from '@field/form-engine';
import { buildExpenseFormSchema } from '../expense-form-schema';

describe('simple expense form', () => {
  const schema = buildExpenseFormSchema('expense_request_test');
  it('publishes as an ordinary form with a required receipt and no custom execution', () => {
    expect(validatePublishableSchema(schema).errors).toEqual([]);
    const fields = schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : []);
    expect(fields.find(field => field.key === 'receipt')).toMatchObject({ type: 'file', required: true,
      validation: { allowedFileExtensions: ['pdf', 'png', 'jpg', 'jpeg'], maxFileSizeMb: 10 } });
    expect(fields.find(field => field.key === 'amount')).toMatchObject({ type: 'currency', required: true });
    expect(fields.some(field => field.type === 'calculated')).toBe(false);
  });
  it('starts the existing manager approval workflow on submission', () => {
    const fields = schema.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : []);
    const plan = evaluateWorkflowStart(schema.workflow, { category: 'travel', amount: '100.00' }, fields);
    expect(plan.errors).toEqual([]);
    expect(plan.triggered).toBe(true);
    expect(plan.resolvedSubmissionStatus).toBe('pending_approval');
    expect(plan.pausedAtApprovalStep?.id).toBe('wf_step_approval_1');
  });
});
