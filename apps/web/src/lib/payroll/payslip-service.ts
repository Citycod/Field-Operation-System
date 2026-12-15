import { compareDecimalInputs, evaluateAdvancedExpression, isDecimalInput, type DecimalCalculationPolicy } from '@field/form-engine';
import type { PayrollPeriodRow, PayrollResultRow } from '@field/types';
import type { MembershipRepository } from '../repositories/membership-repository';
import type { PayrollRepository } from './contracts';
import { hasPermission } from '../permissions/permissions';
import { simplePdf } from '../documents/simple-pdf';
import { payrollError } from './calculation';

export class PayslipService {
  constructor(private readonly payroll: Pick<PayrollRepository, 'getPeriod' | 'listResults'>,
    private readonly memberships: Pick<MembershipRepository, 'findUserMembershipInOrg'>) {}

  async generate(actorId: string, organizationId: string, periodId: string, employeeMembershipId: string): Promise<Uint8Array> {
    const member = await this.memberships.findUserMembershipInOrg(actorId, organizationId);
    if (!member || member.organization_id !== organizationId || member.status !== 'active')
      return payrollError('PAYROLL_FORBIDDEN', 'Active organization membership is required.');
    if (!hasPermission(member.role_key, 'payroll.read') && member.id !== employeeMembershipId)
      return payrollError('PAYROLL_FORBIDDEN', 'Employees may read only their own payslips.');
    const period = await this.payroll.getPeriod(organizationId, periodId);
    if (!period || period.organization_id !== organizationId) return payrollError('PAYROLL_NOT_FOUND', 'Payroll period not found.');
    if (period.status !== 'finalized' || period.statutory_status !== 'calculated' || !period.finalized_at || !period.finalized_by)
      return payrollError('PAYROLL_NOT_READY', 'Payslips require a finalized statutory payroll record.');
    const results = await this.payroll.listResults(organizationId, periodId);
    if (results.some(row => row.organization_id !== organizationId || row.period_id !== periodId))
      return payrollError('PAYROLL_FORBIDDEN', 'Invalid payroll result scope.');
    const employee = results.filter(row => row.membership_id === employeeMembershipId);
    if (employee.length !== 1) return payrollError('PAYROLL_NOT_FOUND', 'Employee payroll result not found.');
    const snapshot = employee[0].input_snapshot as Record<string, unknown> | null;
    const employer = snapshot?.employer as Record<string, unknown> | undefined;
    const testRecord = typeof employer?.name === 'string' && employer.name.startsWith('TEST ');
    return generateFinalizedPayslip(period, employee[0], testRecord);
  }
}

export function generateFinalizedPayslip(period: PayrollPeriodRow, result: PayrollResultRow, sample = false): Uint8Array {
  if (period.status !== 'finalized' || period.statutory_status !== 'calculated' || !period.finalized_at || !period.finalized_by ||
      period.id !== result.period_id || period.organization_id !== result.organization_id)
    return payrollError('PAYROLL_NOT_READY', 'Only a matching finalized payroll result can generate a payslip.');
  const breakdown = result.breakdown as Record<string, unknown>;
  const required = ['basic', 'allowances', 'gross', 'deductions', 'paye', 'employee_pension', 'statutory_deductions', 'net_pay'];
  if (!breakdown || required.some(key => !isDecimalInput(breakdown[key]) || typeof breakdown[key] !== 'string'))
    return payrollError('PAYROLL_NOT_READY', 'Payslip monetary breakdown is incomplete.');
  const policy = period.decimal_policy as unknown as DecimalCalculationPolicy;
  const reconciled = evaluateAdvancedExpression('gross - statutory_deductions', key => breakdown[key], policy);
  if (compareDecimalInputs(reconciled, breakdown.net_pay) !== 0)
    return payrollError('PAYROLL_NOT_READY', 'Payslip result does not reconcile.');
  const snapshot = result.input_snapshot as Record<string, unknown>;
  if (!snapshot || typeof snapshot.statutory !== 'object' || !snapshot.statutory ||
      (snapshot.statutory as Record<string, unknown>).status !== 'calculated')
    return payrollError('PAYROLL_NOT_READY', 'Verified statutory result snapshot is missing.');
  return simplePdf([
    sample ? 'TEST - NOT FOR PAYMENT' : 'PAYSLIP - FINALIZED PAYROLL',
    `Organization: ${period.organization_id}`,
    `Employee membership: ${result.membership_id}`,
    `Pay period: ${period.starts_on} to ${period.ends_on}`,
    `Payroll record: ${period.id}`,
    `Finalized: ${period.finalized_at}`,
    '',
    `Basic pay (NGN): ${breakdown.basic}`,
    `Allowances (NGN): ${breakdown.allowances}`,
    `Gross pay (NGN): ${breakdown.gross}`,
    `Other deductions (NGN): ${breakdown.deductions}`,
    `PAYE (NGN): ${breakdown.paye}`,
    `Employee pension (NGN): ${breakdown.employee_pension}`,
    `Total deductions (NGN): ${breakdown.statutory_deductions}`,
    `NET PAY (NGN): ${breakdown.net_pay}`,
    '',
    `Snapshot SHA-256: ${period.snapshot_hash ?? 'unavailable'}`,
    'Issued from the immutable finalized payroll record.',
  ]);
}
