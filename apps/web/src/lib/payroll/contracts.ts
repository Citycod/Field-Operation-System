import type { DecimalCalculationPolicy, FormSchemaV1 } from '@field/form-engine';
import type { Json, PayrollCompensationRow, PayrollPeriodRow, PayrollResultRow, PayrollPaymentAuthorizationRow, OrganizationMemberRosterItem, PayrollStatutoryInputRow, PayrollStatutoryRuleRow } from '@field/types';
import type { ApprovedYtdSource, MonthlyStatutoryCalculation } from './monthly-statutory';

export interface PayrollComponent {
  key: string;
  label: string;
  amount: string;
  /** Allowance exclusion or deduction treatment is an explicit draft classification, not tax approval. */
  tax_treatment: 'ordinary' | 'exclude_from_draft_taxable';
}
export interface CompensationInput {
  membership_id: string;
  employee_reference: string;
  employment_status: PayrollCompensationRow['employment_status'];
  department: string | null;
  designation: string | null;
  salary_structure: string;
  frequency: 'monthly';
  effective_from: string;
  eligible: boolean;
  basic_salary: string;
  allowances: PayrollComponent[];
  deductions: PayrollComponent[];
  employer_contributions: PayrollComponent[];
}
export interface PayrollDraftResult {
  membership_id: string;
  compensation_id: string;
  input_snapshot: Json;
  breakdown: Record<string, string>;
}
export interface PayrollCalculation {
  definition: { version: 'payroll-draft-v1'; employeeSchemas: Record<string, FormSchemaV1>; totalsSchema: FormSchemaV1 };
  policy: DecimalCalculationPolicy;
  results: PayrollDraftResult[];
  totals: Record<string, string>;
  snapshot_hash: string;
}
export interface PayrollOverview {
  members: OrganizationMemberRosterItem[];
  compensation: PayrollCompensationRow[];
  periods: PayrollPeriodRow[];
  statutoryRules?: PayrollStatutoryRuleRow[];
}
export type StatutoryRuleDraft = Pick<PayrollStatutoryRuleRow, 'rule_key'|'name'|'jurisdiction'|'category'|'effective_from'|'effective_to'|'eligibility'|'taxable_components'|'pensionable_components'|'excluded_components'|'config'|'calculation_order'|'rounding_policy'|'source_references'>;
export interface PayrollRepository {
  listCompensation(organizationId: string): Promise<PayrollCompensationRow[]>;
  listPeriods(organizationId: string): Promise<PayrollPeriodRow[]>;
  getPeriod(organizationId: string, periodId: string): Promise<PayrollPeriodRow | null>;
  listResults(organizationId: string, periodId: string): Promise<PayrollResultRow[]>;
  listStatutoryRules?(organizationId: string): Promise<PayrollStatutoryRuleRow[]>;
  listStatutoryInputs?(organizationId: string, periodId: string): Promise<PayrollStatutoryInputRow[]>;
  listApprovedYtdSources?(organizationId: string, taxYear: string): Promise<ApprovedYtdSource[]>;
  saveStatutoryInput?(organizationId: string, actorId: string, periodId: string, membershipId: string, input: Json): Promise<PayrollStatutoryInputRow>;
  verifyStatutoryInput?(organizationId: string, actorId: string, inputId: string): Promise<PayrollStatutoryInputRow>;
  commitStatutoryCalculation?(organizationId: string, actorId: string, period: PayrollPeriodRow, sourceIds: string[], inputIds: string[], calculation: MonthlyStatutoryCalculation): Promise<PayrollPeriodRow>;
  paymentAuthorization?(organizationId: string, periodId: string): Promise<PayrollPaymentAuthorizationRow | null>;
  authorizePayment?(organizationId: string, actorId: string, period: PayrollPeriodRow, confirmedNetPay: string): Promise<PayrollPaymentAuthorizationRow>;
  finalizePeriod?(organizationId: string, actorId: string, period: PayrollPeriodRow, confirmedNetPay: string): Promise<PayrollPeriodRow>;
  saveStatutoryRule?(organizationId: string, actorId: string, input: StatutoryRuleDraft): Promise<PayrollStatutoryRuleRow>;
  saveCompensation(organizationId: string, actorId: string, input: CompensationInput): Promise<PayrollCompensationRow>;
  createPeriod(organizationId: string, actorId: string, startsOn: string, endsOn: string, policy: DecimalCalculationPolicy | null): Promise<PayrollPeriodRow>;
  configurePeriod(organizationId: string, actorId: string, period: PayrollPeriodRow, policy: DecimalCalculationPolicy | null): Promise<PayrollPeriodRow>;
  /** Atomic CAS, source-version check, result replacement, status change and audit. */
  commitCalculation(organizationId: string, actorId: string, period: PayrollPeriodRow, sourceIds: string[], calculation: PayrollCalculation): Promise<PayrollPeriodRow>;
}
