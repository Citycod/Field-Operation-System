import { validateCompensation } from './calculation';

/** Maps an authoritative, server-validated Form Builder submission to a payroll profile. */
export function profileFromPayrollForm(fields: Record<string, unknown>) {
  const value = (key: string): string => {
    const item = fields[key];
    if (typeof item !== 'string' || !item.trim()) throw new Error(`PAYROLL_INVALID: ${key} is required.`);
    return item.trim();
  };
  if (fields.reviewed !== true) throw new Error('PAYROLL_INVALID: Review confirmation is required.');
  return validateCompensation({
    membership_id: value('employee_membership_id'), employee_reference: value('employee_reference'),
    employment_status: 'employed', department: null, designation: null, salary_structure: 'TEST Form Builder',
    frequency: 'monthly', effective_from: value('effective_from'), eligible: true, basic_salary: value('basic_salary'),
    allowances: [
      { key: 'housing', label: 'Housing', amount: value('housing'), tax_treatment: 'ordinary' },
      { key: 'transport', label: 'Transport', amount: value('transport'), tax_treatment: 'ordinary' },
    ],
    deductions: [{ key: 'other', label: 'Other deductions', amount: value('other_deductions'), tax_treatment: 'ordinary' }],
    employer_contributions: [],
  });
}
