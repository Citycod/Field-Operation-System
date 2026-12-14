import { createHash } from 'node:crypto';
import {
  MINIMAL_VALID_SCHEMA, compareDecimalInputs, evaluateSchemaCalculations, validateDecimalPolicy,
  type DecimalCalculationPolicy, type FieldDefinition, type FormSchemaV1,
} from '@field/form-engine';
import type { Json, PayrollCompensationRow, PayrollPeriodRow, OrganizationMemberRosterItem } from '@field/types';
import type { CompensationInput, PayrollCalculation, PayrollComponent } from './contracts';

export function payrollError(code: string, message: string): never { throw new Error(`${code}: ${message}`); }
export function dateOnly(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return payrollError('PAYROLL_INVALID', 'Use an ISO calendar date with a valid year.');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return payrollError('PAYROLL_INVALID', 'Invalid calendar date.');
  return value;
}
function text(value: unknown, name: string, optional = false): string {
  if (optional && (value === null || value === undefined || value === '')) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > 120) return payrollError('PAYROLL_INVALID', `${name} is required (maximum 120 characters).`);
  return value.trim();
}
export function amount(value: unknown): string {
  if (typeof value !== 'string' || value.length > 80 || !/^\d+(?:\.\d+)?$/.test(value)) return payrollError('PAYROLL_INVALID', 'Amounts must be nonnegative plain decimal strings.');
  return value;
}
function components(raw: unknown): PayrollComponent[] {
  if (!Array.isArray(raw) || raw.length > 32) return payrollError('PAYROLL_INVALID', 'Use at most 32 components per group.');
  const keys = new Set<string>();
  return raw.map(item => {
    if (!item || typeof item !== 'object') return payrollError('PAYROLL_INVALID', 'Invalid component.');
    const key = text(item.key, 'Component key');
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || keys.has(key)) return payrollError('PAYROLL_INVALID', 'Component keys must be unique safe identifiers.');
    keys.add(key);
    if (!['ordinary', 'exclude_from_draft_taxable'].includes(item.tax_treatment)) return payrollError('PAYROLL_INVALID', 'Choose a draft tax classification for each component.');
    return { key, label: text(item.label, 'Component label'), amount: amount(item.amount), tax_treatment: item.tax_treatment };
  });
}
export function validateCompensation(raw: unknown): CompensationInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return payrollError('PAYROLL_INVALID', 'Invalid payroll profile.');
  const v = raw as Record<string, unknown>;
  if (v.frequency !== 'monthly' || typeof v.eligible !== 'boolean' || !['employed', 'on_leave', 'terminated'].includes(String(v.employment_status))) return payrollError('PAYROLL_INVALID', 'Choose employment status, explicit eligibility and monthly frequency.');
  if (v.eligible && v.employment_status === 'terminated') return payrollError('PAYROLL_INVALID', 'A terminated profile cannot be eligible.');
  const employer = components(v.employer_contributions);
  if (employer.some(c => c.tax_treatment !== 'ordinary')) return payrollError('PAYROLL_INVALID', 'Employer contributions are cost-only in this draft foundation; taxable exclusions require a reviewed policy.');
  return {
    membership_id: text(v.membership_id, 'Existing member'), employee_reference: text(v.employee_reference, 'Employee reference'),
    employment_status: v.employment_status as CompensationInput['employment_status'], department: text(v.department, 'Department', true) || null,
    designation: text(v.designation, 'Designation', true) || null, salary_structure: text(v.salary_structure, 'Salary structure'), frequency: 'monthly',
    effective_from: dateOnly(v.effective_from), eligible: v.eligible, basic_salary: amount(v.basic_salary),
    allowances: components(v.allowances), deductions: components(v.deductions), employer_contributions: employer,
  };
}
export function monthlyPeriod(month: unknown) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return payrollError('PAYROLL_INVALID', 'Select a calendar month.');
  const start = dateOnly(`${month}-01`);
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1); date.setUTCDate(0);
  return { start, end: date.toISOString().slice(0, 10) };
}
const metrics = ['basic', 'allowances', 'gross', 'deductions', 'employer_contributions', 'draft_taxable', 'draft_net', 'employer_cost'] as const;
function schema(fields: FieldDefinition[]): FormSchemaV1 {
  const s = structuredClone(MINIMAL_VALID_SCHEMA);
  s.form = { id: 'payroll-draft-v1', key: 'payroll_draft', title: 'Payroll draft calculation', schemaVersion: 1 };
  s.tabs = []; s.header.sections = [{ id: 'payroll', key: 'payroll', title: 'Payroll', order: 0, fields }];
  return s;
}
function calculated(key: string, formula: string, policy: DecimalCalculationPolicy): FieldDefinition {
  return { id: key, key, label: key, order: 0, type: 'calculated', calculationConfig: { operation: 'custom', formula, execution: { version: 2, language: 'expression', policy } } };
}
function computeEmployee(profile: CompensationInput, policy: DecimalCalculationPolicy) {
  const fields: Record<string, string> = { basic_input: profile.basic_salary };
  const definitions: FieldDefinition[] = [{ id: 'basic_input', key: 'basic_input', type: 'currency', label: 'Basic salary', order: 0 }];
  const sumGroup = (name: string, entries: PayrollComponent[]) => {
    const refs = entries.map((component, index) => {
      const key = `${name}_${index}`;
      definitions.push({ id: key, key, type: 'currency', label: component.label, order: index }); fields[key] = component.amount;
      return key;
    });
    return refs.length ? `SUM(${refs.join(',')})` : '0';
  };
  const allowances = sumGroup('allowance', profile.allowances);
  const deductions = sumGroup('deduction', profile.deductions);
  const contributions = sumGroup('contribution', profile.employer_contributions);
  const exclusions = sumGroup('exclusion', [...profile.allowances, ...profile.deductions].filter(c => c.tax_treatment === 'exclude_from_draft_taxable'));
  definitions.push(calculated('basic', 'basic_input', policy), calculated('allowances', allowances, policy), calculated('gross', 'basic + allowances', policy),
    calculated('deductions', deductions, policy), calculated('employer_contributions', contributions, policy),
    calculated('draft_exclusions', exclusions, policy), calculated('draft_taxable', 'gross - draft_exclusions', policy),
    calculated('draft_net', 'gross - deductions', policy), calculated('employer_cost', 'gross + employer_contributions', policy));
  const definition = schema(definitions);
  const result = evaluateSchemaCalculations(definition, { fields });
  if (result.errors.length) return payrollError('PAYROLL_CALCULATION_FAILED', result.errors.map(e => e.message).join('; '));
  const breakdown = Object.fromEntries(metrics.map(key => [key, result.fields[key] as string]));
  if (compareDecimalInputs(breakdown.draft_net, '0') < 0 || compareDecimalInputs(breakdown.draft_taxable, '0') < 0) return payrollError('PAYROLL_CALCULATION_FAILED', 'Deductions/exclusions exceed the draft earnings.');
  return { definition, breakdown };
}
export function calculatePayrollDraft(period: PayrollPeriodRow, profiles: PayrollCompensationRow[], members: OrganizationMemberRosterItem[], employerName: string): PayrollCalculation {
  const policy = period.decimal_policy as unknown as DecimalCalculationPolicy;
  try { validateDecimalPolicy(policy); } catch { return payrollError('PAYROLL_POLICY_REQUIRED', 'Select an explicit decimal policy before calculating.'); }
  if (period.status !== 'draft' && period.status !== 'calculated') return payrollError('PAYROLL_IMMUTABLE', 'Only draft or calculated periods can be recalculated.');
  const current = new Map<string, PayrollCompensationRow>();
  for (const row of profiles) {
    if (row.organization_id !== period.organization_id) return payrollError('PAYROLL_FORBIDDEN', 'Foreign compensation source.');
    const previous = current.get(row.membership_id);
    if (row.effective_from <= period.starts_on && (!previous || previous.effective_from < row.effective_from || (previous.effective_from === row.effective_from && previous.version < row.version))) current.set(row.membership_id, row);
  }
  const active = new Map(members.filter(m => m.status === 'active' && m.organization_id === period.organization_id).map(m => [m.membership_id, m]));
  if (profiles.some(p => p.effective_from > period.starts_on && p.effective_from <= period.ends_on)) return payrollError('PAYROLL_PRORATION_REQUIRED', 'Compensation changes inside the month require a reviewed proration policy, including new starters.');
  const selected = [...current.values()].filter(p => p.eligible && p.employment_status !== 'terminated');
  if (!selected.length || selected.length > 200) return payrollError('PAYROLL_INVALID', 'A draft calculation requires 1–200 eligible profiles.');
  const employeeSchemas: Record<string, FormSchemaV1> = {};
  const results = selected.sort((a, b) => a.membership_id.localeCompare(b.membership_id)).map(row => {
    const member = active.get(row.membership_id);
    if (!member) return payrollError('PAYROLL_INACTIVE_MEMBER', 'An eligible profile is not an active member; resolve eligibility explicitly.');
    const profile = validateCompensation(row);
    const computed = computeEmployee(profile, policy);
    employeeSchemas[row.membership_id] = computed.definition;
    return { membership_id: row.membership_id, compensation_id: row.id, breakdown: computed.breakdown,
      input_snapshot: { profile: JSON.parse(JSON.stringify(profile)), compensation_id: row.id, compensation_version: row.version, employee: { user_id: member.user_id, name: [member.first_name, member.last_name].filter(Boolean).join(' ') || member.email }, employer: { organization_id: period.organization_id, name: employerName }, period: { starts_on: period.starts_on, ends_on: period.ends_on, currency: period.currency }, statutory_status: 'not_assessed', payment_status: 'not_recorded' } as Json };
  });
  const totalsSchema = schema(metrics.map(key => ({ id: `total_${key}`, key: `total_${key}`, label: key, type: 'calculated', order: 0, calculationConfig: { operation: 'sum', source: `employees.${key}`, execution: { version: 2, language: 'expression', policy } } })));
  totalsSchema.tabs = [{ id: 'employees', key: 'employees', title: 'Employee results', type: 'details', order: 0, configuration: { columns: metrics.map((key, order) => ({ id: key, key, type: 'currency', label: key, order })) } }];
  const totalResult = evaluateSchemaCalculations(totalsSchema, { fields: {}, details: { employees: results.map(r => ({ id: r.membership_id, values: r.breakdown })) } });
  if (totalResult.errors.length) return payrollError('PAYROLL_CALCULATION_FAILED', 'Unable to calculate payroll totals.');
  const totals = Object.fromEntries(metrics.map(key => [key, totalResult.fields[`total_${key}`] as string]));
  const definition = { version: 'payroll-draft-v1' as const, employeeSchemas, totalsSchema };
  const snapshot_hash = createHash('sha256').update(JSON.stringify({ period: { id: period.id, revision: period.revision, starts_on: period.starts_on, ends_on: period.ends_on }, definition, policy, results, totals })).digest('hex');
  return { definition, policy, results, totals, snapshot_hash };
}
