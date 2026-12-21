import { describe, expect, it } from 'vitest';
import { advanceWorkflowFromApproval, evaluateSchemaCalculations, validatePublishableSchema } from '@field/form-engine';
import { buildPurchaseRequisitionSchema } from '../purchase-requisition-schema';
import { renderPurchaseRequisitionPdf, requisitionItemRows } from '../../documents/purchase-requisition-pdf';
import { PDFDocument } from 'pdf-lib';
import { currentUserDefaultFields } from '../current-user-defaults';

describe('purchase requisition template', () => {
  it('prefills requestor details on older immutable published schemas', () => {
    const schema = buildPurchaseRequisitionSchema('purchase_requisition_legacy', '100');
    const requestor = schema.header.sections.find(section => section.key === 'requestor')!;
    requestor.fields = requestor.fields.map(field => field.key === 'employee_id'
      ? { ...field, defaultValue: '{{currentUser.membershipId}}' }
      : ['department', 'phone'].includes(field.key) ? { ...field, defaultValue: undefined } : field);
    const defaults = currentUserDefaultFields(schema, { first_name: 'TEST', last_name: 'A', email: 'test@example.com' } as never,
      { department: 'QA', employeeReference: 'TEST-001', phone: '000-000' });
    expect(defaults).toMatchObject({ requestor_name: 'TEST A', department: 'QA', employee_id: 'TEST-001',
      phone: '000-000', email: 'test@example.com' });
  });
  it('publishes and recomputes four item totals using decimal strings', async () => {
    const schema = buildPurchaseRequisitionSchema('purchase_requisition_test', '22.40');
    expect(validatePublishableSchema(schema).errors).toEqual([]);
    const rows = [
      { id: '1', values: { description: 'A', quantity: '1', unit_price: '0.1', tax_percent: '0', uom: 'EA' } },
      { id: '2', values: { description: 'B', quantity: '1', unit_price: '0.2', tax_percent: '0', uom: 'EA' } },
      { id: '3', values: { description: 'C', quantity: '2', unit_price: '10', tax_percent: '5', uom: 'EA' } },
      { id: '4', values: { description: 'D', quantity: '1', unit_price: '1', tax_percent: '10', uom: 'EA' } },
    ];
    const result = evaluateSchemaCalculations(schema, { fields: { grand_total: '999999' }, details: { items: rows } });
    expect(result.errors).toEqual([]);
    expect(result.fields).toMatchObject({ sub_total: '21.30', tax_total: '1.10', grand_total: '22.40' });
    expect(result.details.items.map(row => row.values.amount)).toEqual(['0.10', '0.20', '20.00', '1.00']);
    expect(requisitionItemRows(schema, { [schema.tabs[0].id]: result.details.items })).toHaveLength(4);
    const below = advanceWorkflowFromApproval(schema.workflow, 'wf_step_approval_1', 'approved', { grand_total: '22.40' }, []);
    expect(below.resolvedSubmissionStatus).toBe('approved');
    const above = advanceWorkflowFromApproval(schema.workflow, 'wf_step_approval_1', 'approved', { grand_total: '22.41' }, []);
    expect(above.pausedAtApprovalStep?.id).toBe('pr_extra_approval');
    const pdf = await renderPurchaseRequisitionPdf({ schema, companyName: 'TEST Company', number: 'PR-2026-000001',
      status: 'submitted', createdAt: '2026-12-20T00:00:00Z', fields: { ...result.fields, currency: 'NGN' }, rows: result.details.items });
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
