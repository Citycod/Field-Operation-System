import { createDefaultFlowWorkflow, type FormSchemaV1 } from '@field/form-engine';

export function buildContractFormSchema(key: string): FormSchemaV1 {
  const workflow = createDefaultFlowWorkflow('Employment contract');
  workflow.steps = workflow.steps.map(step => step.type === 'approval'
    ? { ...step, name: 'Business administrator review', assignees: [{ type: 'role' as const, value: 'business_admin', label: 'Business Administrator' }] }
    : step);
  return {
    schemaVersion: 1,
    form: { id: `form_${key}`, key, title: 'Employment contract details',
      description: 'Prepare one employee contract using a versioned PDF template.', schemaVersion: 1 },
    header: { columns: 2, sections: [] },
    tabs: [{ id: 'tab_contract', key: 'contract', title: 'Contract details', type: 'form', order: 0, sections: [
      { id: 'section_employee', key: 'employee', title: 'Employee', order: 0, columns: 2, fields: [
        { id: 'field_employee_membership_id', key: 'employee_membership_id', type: 'text', label: 'Employee membership ID', order: 0, required: true },
        { id: 'field_employee_name', key: 'employee_name', type: 'text', label: 'Employee full name', order: 1, required: true },
        { id: 'field_job_title', key: 'job_title', type: 'text', label: 'Job title', order: 2, required: true },
        { id: 'field_work_location', key: 'work_location', type: 'text', label: 'Work location', order: 3, required: true },
      ] },
      { id: 'section_terms', key: 'terms', title: 'Terms', order: 1, columns: 2, fields: [
        { id: 'field_start_date', key: 'start_date', type: 'date', label: 'Start date', order: 0, required: true },
        { id: 'field_monthly_salary', key: 'monthly_salary', type: 'currency', currencyCode: 'NGN', label: 'Monthly gross salary (NGN)', order: 1, required: true },
        { id: 'field_terms_note', key: 'terms_note', type: 'textarea', label: 'Additional terms', order: 2, required: true },
      ] },
    ] }],
    rules: [], workflow, listView: { columns: [] },
    permissions: { createRoles: ['business_admin', 'super_admin'], readOwnRoles: ['employee', 'business_admin', 'super_admin'],
      readAllRoles: ['business_admin', 'super_admin'], manageFormRoles: ['business_admin', 'super_admin'] },
    settings: { allowDrafts: true, referenceNumber: { enabled: true, prefix: 'CON-', sequenceLength: 6 },
      documentTemplate: { kind: 'employment_contract', title: 'Employment contract', recipientFieldKey: 'employee_membership_id',
        body: 'EMPLOYMENT CONTRACT\n\nThis agreement is prepared for {{employee_name}}.\nJob title: {{job_title}}\nWork location: {{work_location}}\nStart date: {{start_date}}\nMonthly gross salary (NGN): {{monthly_salary}}\n\nAdditional terms: {{terms_note}}\n\nApproval of this form records internal review only. Signature and legal execution remain separate.' } },
  };
}
