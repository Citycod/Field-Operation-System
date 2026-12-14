import type { DecimalCalculationPolicy, FieldDefinition, FormSchemaV1 } from '@field/form-engine';

/** Draft input form only. The statutory payroll service remains authoritative. */
export function buildPayrollInputSchema(formKey: string, policy: DecimalCalculationPolicy): FormSchemaV1 {
  const money = (key: string, label: string, order: number): FieldDefinition => ({
    id: `field_${key}`, key, type: 'currency', label, order, required: true, currencyCode: 'NGN',
  });
  const calculated = (key: string, label: string, formula: string, order: number): FieldDefinition => ({
    id: `field_${key}`, key, type: 'calculated', label, order, readOnly: true,
    calculationConfig: { operation: 'custom', formula, execution: { version: 2, language: 'expression', policy } },
  });
  const section = (key: string, title: string, order: number, fields: FieldDefinition[]) => ({
    id: `section_${key}`, key, title, order, columns: 2, fields,
  });
  return {
    schemaVersion: 1,
    form: { id: `form_${formKey}`, key: formKey, title: 'Payroll input — TEST FIGURES',
      description: 'One employee per submission. Preview figures require approved payroll and statutory rules before use.', schemaVersion: 1 },
    header: { columns: 2, sections: [] },
    tabs: [{ id: 'tab_payroll', key: 'payroll', title: 'Payroll input', type: 'form', order: 0, sections: [
      section('employee', 'Employee', 0, [
        { id: 'field_employee_membership_id', key: 'employee_membership_id', type: 'text', label: 'Employee membership ID', order: 0, required: true },
        { id: 'field_pay_period', key: 'pay_period', type: 'text', label: 'Pay period (YYYY-MM)', order: 1, required: true,
          validation: { pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } },
      ]),
      section('earnings', 'Earnings', 1, [money('base_pay', 'Base pay', 0), money('allowances', 'Allowances', 1), money('bonus', 'Bonus', 2)]),
      section('gross', 'Gross pay', 2, [calculated('gross_pay', 'Gross pay preview', 'base_pay + allowances + bonus', 0)]),
      section('tax', 'Tax inputs and preview', 3, [
        money('tax_threshold', 'Configured tax threshold', 0),
        { id: 'field_tax_rate_low', key: 'tax_rate_low', type: 'number', label: 'Configured lower rate (%)', order: 1, required: true },
        { id: 'field_tax_rate_high', key: 'tax_rate_high', type: 'number', label: 'Configured upper rate (%)', order: 2, required: true },
        calculated('tax_preview', 'Tax preview — TEST FIGURES',
          'IF(gross_pay > tax_threshold, IF(gross_pay > 0, tax_threshold * tax_rate_low / 100 + (gross_pay - tax_threshold) * tax_rate_high / 100, 0), IF(gross_pay > 0, gross_pay * tax_rate_low / 100, 0))', 3),
      ]),
      section('pension_deductions', 'Pension and deductions', 4, [
        { id: 'field_pension_rate', key: 'pension_rate', type: 'number', label: 'Configured pension rate (%)', order: 0, required: true },
        money('other_deductions', 'Other deductions', 1),
        calculated('pension_preview', 'Pension preview — TEST FIGURES', 'gross_pay * pension_rate / 100', 2),
      ]),
      section('net', 'Net pay', 5, [calculated('net_pay_preview', 'Net pay preview — TEST FIGURES',
        'gross_pay - tax_preview - pension_preview - other_deductions', 0)]),
      section('review', 'Review', 6, [
        { id: 'field_reviewed', key: 'reviewed', type: 'checkbox', label: 'I reviewed these input figures', order: 0, required: true },
      ]),
      section('approval', 'Approval', 7, [
        { id: 'field_approval_note', key: 'approval_note', type: 'text', label: 'Approval', order: 0, readOnly: true,
          helpText: 'Approval is performed in the existing payroll period workflow after server statutory assessment.' },
      ]),
    ] }],
    rules: [], workflow: null, listView: { columns: [] },
    permissions: { createRoles: ['business_admin', 'super_admin'], readAllRoles: ['business_admin', 'super_admin'], manageFormRoles: ['business_admin', 'super_admin'] },
    settings: { allowDrafts: true, referenceNumber: { enabled: true, prefix: 'PAY-IN-', sequenceLength: 6 } },
  };
}
