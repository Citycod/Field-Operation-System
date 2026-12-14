import type { Json } from './database';

export interface PayrollCompensationRow {
  id: string;
  organization_id: string;
  membership_id: string;
  version: number;
  employee_reference: string;
  employment_status: 'employed' | 'on_leave' | 'terminated';
  department: string | null;
  designation: string | null;
  salary_structure: string;
  frequency: 'monthly';
  effective_from: string;
  eligible: boolean;
  basic_salary: string;
  allowances: Json;
  deductions: Json;
  employer_contributions: Json;
  created_by: string;
  created_at: string;
}
export interface PayrollPeriodRow {
  id: string;
  organization_id: string;
  starts_on: string;
  ends_on: string;
  frequency: 'monthly';
  currency: 'NGN';
  status: 'draft' | 'calculated' | 'under_review' | 'approved' | 'rejected' | 'finalized';
  revision: number;
  decimal_policy: Json | null;
  calculation_definition: Json | null;
  totals: Json | null;
  snapshot_hash: string | null;
  statutory_status: 'not_assessed' | 'pending_rules' | 'calculated' | 'approved';
  statutory_rule_versions: Json;
  approval_instance_id: string | null;
  created_by: string;
  calculated_by: string | null;
  created_at: string;
  calculated_at: string | null;
  finalized_by: string | null;
  finalized_at: string | null;
}
export interface PayrollPaymentAuthorizationRow {
  organization_id: string;
  period_id: string;
  approval_instance_id: string;
  snapshot_hash: string;
  net_pay: string;
  approved_by: string;
  approved_at: string;
}
export interface PayrollStatutoryRuleRow {
  id: string;
  organization_id: string;
  rule_key: string;
  version: number;
  name: string;
  jurisdiction: string;
  category: 'paye' | 'pension' | 'employee_deduction' | 'employer_contribution';
  effective_from: string;
  effective_to: string | null;
  eligibility: Json;
  taxable_components: string[];
  pensionable_components: string[];
  excluded_components: string[];
  config: Json;
  calculation_order: number;
  rounding_policy: Json;
  source_references: Json;
  approval_status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'retired';
  created_by: string;
  approved_by: string | null;
  approval_instance_id: string | null;
  created_at: string;
  approved_at: string | null;
}
export interface PayrollResultRow {
  id: string;
  organization_id: string;
  period_id: string;
  membership_id: string;
  compensation_id: string;
  input_snapshot: Json;
  breakdown: Json;
  created_at: string;
}
export interface PayrollStatutoryInputRow {
  id: string;
  organization_id: string;
  period_id: string;
  membership_id: string;
  version: number;
  draft_snapshot_hash: string;
  input: Json;
  status: 'draft' | 'verified';
  created_by: string;
  verified_by: string | null;
  created_at: string;
  verified_at: string | null;
}
/** Writes are restricted to the server RPC; these shapes describe the database. */
export type PayrollTable<Row> = { Row: { [K in keyof Row]: Row[K] }; Insert: Partial<Row>; Update: Partial<Row>; Relationships: [] };
