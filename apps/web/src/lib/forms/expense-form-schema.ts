import { createDefaultFlowWorkflow, type FormSchemaV1 } from '@field/form-engine';

/** A business form assembled from the generic schema, renderer and approval workflow. */
export function buildExpenseFormSchema(key: string): FormSchemaV1 {
  return {
    schemaVersion: 1,
    form: { id: `form_${key}`, key, title: 'Expense request',
      description: 'Submit one expense with its receipt for manager approval.', schemaVersion: 1 },
    header: { columns: 2, sections: [] },
    tabs: [{ id: 'tab_expense', key: 'expense', title: 'Expense', type: 'form', order: 0, sections: [
      { id: 'section_expense', key: 'expense_details', title: 'Expense details', order: 0, columns: 2, fields: [
        { id: 'field_date', key: 'expense_date', type: 'date', label: 'Expense date', order: 0, required: true },
        { id: 'field_category', key: 'category', type: 'dropdown', label: 'Category', order: 1, required: true,
          options: ['Travel', 'Meals', 'Supplies', 'Other'].map(label => ({ key: label.toLowerCase(), label, value: label.toLowerCase() })) },
        { id: 'field_amount', key: 'amount', type: 'currency', currencyCode: 'NGN', label: 'Amount (NGN)', order: 2, required: true },
        { id: 'field_purpose', key: 'purpose', type: 'textarea', label: 'Business purpose', order: 3, required: true, validation: { maxLength: 2000 } },
        { id: 'field_receipt', key: 'receipt', type: 'file', label: 'Receipt', order: 4, required: true,
          validation: { allowedFileExtensions: ['pdf', 'png', 'jpg', 'jpeg'], maxFileSizeMb: 10 } },
      ] },
      { id: 'section_review', key: 'review', title: 'Review', order: 1, columns: 1, fields: [
        { id: 'field_review_note', key: 'review_note', type: 'text', label: 'Approval', order: 0, readOnly: true,
          helpText: 'Submission starts the existing manager approval workflow.' },
      ] },
    ] }],
    rules: [], workflow: createDefaultFlowWorkflow('Expense request'),
    listView: { columns: [] },
    permissions: { createRoles: ['employee', 'manager', 'business_admin', 'super_admin'],
      readOwnRoles: ['employee', 'manager', 'business_admin', 'super_admin'],
      readAllRoles: ['manager', 'business_admin', 'super_admin'],
      manageFormRoles: ['business_admin', 'super_admin'] },
    settings: { allowDrafts: true, referenceNumber: { enabled: true, prefix: 'EXP-', sequenceLength: 6 } },
  };
}
