import type { DecimalCalculationPolicy, FieldDefinition, FormSchemaV1 } from '@field/form-engine';

/** One employee profile per form submission. Statutory figures are server calculated. */
export function buildPayrollProfileForm(key: string, policy: DecimalCalculationPolicy): FormSchemaV1 {
  const input = (fieldKey: string, label: string, order: number, type: 'text' | 'currency' = 'currency'): FieldDefinition => ({
    id: `field_${fieldKey}`, key: fieldKey, label, type, order, required: true,
    ...(type === 'currency' ? { currencyCode: 'NGN' } : {}),
  });
  const note = (fieldKey: string, label: string, helpText: string, order: number): FieldDefinition => ({
    id: `field_${fieldKey}`, key: fieldKey, label, type: 'text', order, readOnly: true, helpText,
  });
  const section = (sectionKey: string, title: string, order: number, fields: FieldDefinition[]) => ({
    id: `section_${sectionKey}`, key: sectionKey, title, order, columns: 2, fields,
  });
  return {
    schemaVersion: 1,
    form: { id: `form_${key}`, key, title: 'TEST Payroll employee input', schemaVersion: 1,
      description: 'One employee per submission. Approved statutory rules and verified evidence determine final pay.' },
    header: { columns: 2, sections: [] },
    tabs: [{ id: 'tab_payroll', key: 'payroll', title: 'Payroll', type: 'form', order: 0, sections: [
      section('employee', 'Employee', 0, [input('employee_membership_id', 'Employee membership ID', 0, 'text'), input('employee_reference', 'Employee reference', 1, 'text'),
        { id: 'field_effective_from', key: 'effective_from', label: 'Effective from (YYYY-MM-DD)', type: 'text', order: 2, required: true,
          validation: { pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }]),
      section('earnings', 'Earnings', 1, [input('basic_salary', 'Basic salary', 0), input('housing', 'Housing allowance', 1), input('transport', 'Transport allowance', 2)]),
      section('gross', 'Gross pay', 2, [{ id: 'field_gross_pay', key: 'gross_pay', type: 'calculated', label: 'Gross pay preview', order: 0, readOnly: true,
        calculationConfig: { operation: 'custom', formula: 'basic_salary + housing + transport', execution: { version: 2, language: 'expression', policy } } }]),
      section('tax', 'Tax', 3, [note('tax_note', 'PAYE', 'The server calculates PAYE from the approved effective rule and verified inputs.', 0)]),
      section('pension', 'Pension and deductions', 4, [input('other_deductions', 'Other deductions', 0),
        note('pension_note', 'Pension', 'The server calculates pension from the approved effective rule.', 1)]),
      section('net', 'Net pay', 5, [note('net_note', 'Net pay', 'Final net pay is shown after server statutory assessment and approval.', 0)]),
      section('review', 'Review', 6, [{ id: 'field_reviewed', key: 'reviewed', type: 'checkbox', label: 'I reviewed these figures', order: 0, required: true }]),
      section('approval', 'Approval', 7, [note('approval_note', 'Approval', 'The payroll period uses the shared approval workflow.', 0)]),
    ] }],
    rules: [], workflow: null, listView: { columns: [] },
    permissions: { createRoles: ['business_admin', 'super_admin'], readAllRoles: ['business_admin', 'super_admin'], manageFormRoles: ['business_admin', 'super_admin'] },
    settings: { allowDrafts: true, referenceNumber: { enabled: true, prefix: 'PAY-IN-', sequenceLength: 6 } },
  };
}
