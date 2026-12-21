import { createDefaultFlowWorkflow, type FormSchemaV1 } from '@field/form-engine';
import type { FieldDefinition } from '@field/form-engine';

const policy = { id: 'purchase-requisition-money-v1', scale: 2, significantDigits: 18,
  rounding: 'half-up' as const, roundingStage: 'result' as const };

const field = (key: string, label: string, type: 'text' | 'date' | 'textarea' | 'currency', order: number, required = false): FieldDefinition =>
  ({ id: `pr_${key}`, key, label, type, order, required, ...(type === 'currency' ? { currencyCode: 'NGN' } : {}) });
const calculated = (key: string, label: string, order: number, formula: string): FieldDefinition => ({
  id: `pr_${key}`, key, label, type: 'calculated', order, readOnly: true,
  calculationConfig: { operation: 'custom', formula, execution: { version: 2, language: 'expression', policy } },
});
const aggregate = (key: string, label: string, order: number, source: string): FieldDefinition => ({
  id: `pr_${key}`, key, label, type: 'calculated', order, readOnly: true,
  calculationConfig: { operation: 'sum', source, execution: { version: 2, language: 'expression', policy } },
});

/** Configured form definition. All runtime behavior remains in the shared engine. */
export function buildPurchaseRequisitionSchema(key: string, approvalThreshold: string): FormSchemaV1 {
  if (!/^\d+(?:\.\d{1,2})?$/.test(approvalThreshold)) throw new Error('Enter a non-negative approval threshold with at most two decimals.');
  const workflow = createDefaultFlowWorkflow('Purchase requisition');
  workflow.steps = [
    ...workflow.steps.filter(step => step.id !== 'wf_step_end_approved'),
    { id: 'pr_threshold', key: 'threshold', name: 'Extra approval threshold', type: 'condition',
      branches: [{ id: 'pr_over_threshold', label: 'Above threshold', conditionLogic: 'AND',
        conditions: [{ id: 'pr_amount_check', fieldId: 'grand_total', operator: 'greaterThan', value: approvalThreshold }],
        targetStepId: 'pr_extra_approval' }], defaultTargetStepId: 'wf_step_end_approved' },
    { id: 'pr_extra_approval', key: 'extra_approval', name: 'Additional approval', type: 'approval', mode: 'single',
      assignees: [{ type: 'role', value: 'business_admin', label: 'Business Administrator' }], requireCommentOnReject: true },
    { id: 'wf_step_end_approved', key: 'end_approved', name: 'Approved', type: 'end', outcome: 'approved', finalStatus: 'approved' },
  ];
  workflow.transitions = [
    ...workflow.transitions.filter(item => item.id !== 'wf_tr_review_approved'),
    { id: 'pr_review_threshold', fromStepId: 'wf_step_approval_1', toStepId: 'pr_threshold', outcome: 'approved' },
    { id: 'pr_extra_approved', fromStepId: 'pr_extra_approval', toStepId: 'wf_step_end_approved', outcome: 'approved' },
    { id: 'pr_extra_rejected', fromStepId: 'pr_extra_approval', toStepId: 'wf_step_end_rejected', outcome: 'rejected' },
  ];
  const priority = { id: 'pr_priority', key: 'priority', label: 'Priority', type: 'dropdown' as const, order: 0, required: true,
    defaultValue: 'normal', options: ['Low', 'Normal', 'High'].map(label => ({ key: label.toLowerCase(), label, value: label.toLowerCase() })) };
  const tab = (id: string, title: string, icon: NonNullable<FormSchemaV1['tabs'][number]['icon']>, fields: FieldDefinition[] = []) => ({
    id: `pr_tab_${id}`, key: id, title, icon, type: 'form' as const, order: 0,
    sections: fields.length ? [{ id: `pr_section_${id}`, key: `${id}_details`, title, order: 0, columns: 2, fields }] : [],
  });
  return {
    schemaVersion: 1,
    form: { id: `form_${key}`, key, title: 'Purchase Requisition', description: 'Request goods or services for approval.', schemaVersion: 1 },
    layout: { documentHeader: { enabled: true, showLogo: true, showDate: true, showStatus: true, priorityFieldKey: 'priority' },
      detailsHeading: 'Details', actionBar: true },
    header: { columns: 3, sections: [
      { id: 'pr_requestor', key: 'requestor', title: 'Requestor information', order: 0, width: 'third', presentation: { kind: 'infoCard', icon: 'person' }, fields: [
        { ...field('requestor_name', 'Requestor', 'text', 0, true), defaultValue: '{{currentUser.name}}' },
        { ...field('department', 'Department', 'text', 1), defaultValue: '{{currentUser.department}}' },
        { ...field('employee_id', 'Employee ID', 'text', 2), defaultValue: '{{currentUser.employeeReference}}' },
        { ...field('phone', 'Phone', 'text', 3), defaultValue: '{{currentUser.phone}}' },
        { ...field('email', 'Email', 'text', 4, true), defaultValue: '{{currentUser.email}}' },
      ] },
      { id: 'pr_delivery', key: 'delivery', title: 'Delivery information', order: 1, width: 'third', presentation: { kind: 'infoCard', icon: 'delivery' }, fields: [
        field('deliver_to', 'Deliver to', 'text', 0, true), field('delivery_address', 'Address', 'textarea', 1, true),
        field('requested_date', 'Requested delivery date', 'date', 2, true), field('shipping_method', 'Shipping method', 'text', 3),
        field('incoterms', 'Incoterms', 'text', 4),
      ] },
      { id: 'pr_purchase', key: 'purchase', title: 'Purchase information', order: 2, width: 'third', presentation: { kind: 'infoCard', icon: 'purchase' }, fields: [
        priority, field('buyer', 'Buyer', 'text', 1),
        { id: 'pr_currency', key: 'currency', label: 'Currency', type: 'dropdown', order: 2, required: true, defaultValue: 'NGN',
          options: ['NGN', 'USD', 'GBP', 'EUR'].map(value => ({ key: value, label: value, value })) },
        field('payment_terms', 'Payment terms', 'text', 3), field('cost_center', 'Cost center', 'text', 4),
        field('project_code', 'Project code', 'text', 5),
      ] },
      { id: 'pr_totals', key: 'totals', title: 'Totals', order: 3, width: 'full', fields: [
        aggregate('sub_total', 'Sub total', 0, 'items.amount'), aggregate('tax_total', 'Tax total', 1, 'items.tax_amount'),
        calculated('grand_total', 'Grand total', 2, 'fields.sub_total + fields.tax_total'),
      ] },
    ] },
    tabs: ([
      { id: 'pr_tab_items', key: 'items', title: 'Items', icon: 'items', type: 'details', order: 0,
        configuration: { allowAdd: true, allowEdit: true, allowDelete: true, minRows: 1, columns: [
          { id: 'pr_description', key: 'description', label: 'Item description', type: 'text', order: 0, required: true },
          { id: 'pr_item_code', key: 'item_code', label: 'Item code', type: 'text', order: 1 },
          { id: 'pr_category', key: 'category', label: 'Category', type: 'text', order: 2 },
          { id: 'pr_quantity', key: 'quantity', label: 'Quantity', type: 'number', order: 3, required: true },
          { id: 'pr_uom', key: 'uom', label: 'UOM', type: 'text', order: 4, required: true },
          { id: 'pr_unit_price', key: 'unit_price', label: 'Unit price', type: 'currency', order: 5, required: true },
          { id: 'pr_tax_percent', key: 'tax_percent', label: 'Tax %', type: 'number', order: 6, required: true },
          { ...calculated('amount', 'Amount', 7, 'row.quantity * row.unit_price'), order: 7 },
          { ...calculated('tax_amount', 'Tax amount', 8, 'row.amount * row.tax_percent / 100'), order: 8 },
          { id: 'pr_need_by', key: 'need_by_date', label: 'Need by date', type: 'date', order: 9 },
        ], totals: { subtotalFieldKey: 'sub_total', taxFieldKey: 'tax_total', grandTotalFieldKey: 'grand_total', currencyFieldKey: 'currency' } },
      },
      tab('accounting', 'Accounting', 'accounting', [field('account_code', 'Account code', 'text', 0), field('analytic_distribution', 'Analytic distribution', 'text', 1)]),
      tab('vendor', 'Vendor', 'vendor', [field('vendor_name', 'Vendor name', 'text', 0), field('vendor_reference', 'Vendor reference', 'text', 1)]),
      tab('shipping', 'Shipping', 'shipping', [field('shipping_notes', 'Shipping instructions', 'textarea', 0)]),
      tab('justification', 'Justification', 'justification', [field('business_justification', 'Business justification', 'textarea', 0, true)]),
      tab('approvals', 'Approvals', 'approvals'),
      { id: 'pr_tab_notes', key: 'notes', title: 'Notes', icon: 'notes', type: 'notes', order: 6, appendOnly: true,
        showAuthor: true, showTimestamp: true, allowAttachments: false, defaultVisibility: 'internal' },
      { id: 'pr_tab_attachments', key: 'attachments', title: 'Attachments', icon: 'attachments', type: 'documents', order: 7,
        allowMultiple: true, required: false, maxFiles: 10, maxFileSizeMb: 5, allowedExtensions: ['pdf', 'png', 'jpg', 'jpeg'], allowDeleteBeforeSubmit: true },
    ] satisfies FormSchemaV1['tabs']).map((item, order) => ({ ...item, order })),
    rules: [], workflow, listView: { columns: [] },
    permissions: { createRoles: ['employee', 'manager', 'business_admin', 'super_admin'], readOwnRoles: ['employee', 'manager', 'business_admin', 'super_admin'],
      readAllRoles: ['manager', 'business_admin', 'super_admin'], manageFormRoles: ['business_admin', 'super_admin'] },
    settings: { allowDrafts: true, referenceNumber: { enabled: true, prefix: 'PR', sequenceLength: 6 } },
  };
}
