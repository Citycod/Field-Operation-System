import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import type { Json, PayrollCompensationRow, PayrollPeriodRow, PayrollResultRow, PayrollStatutoryInputRow, PayrollStatutoryRuleRow, OrganizationMemberRosterItem } from '@field/types';
import type { MembershipRepository } from '../../repositories/membership-repository';
import type { PayrollRepository, PayrollCalculation } from '../../payroll/contracts';
import { calculatePayrollDraft } from '../../payroll/calculation';
import type { ApprovedYtdSource } from '../../payroll/monthly-statutory';
import { PayrollService } from '../payroll-service';

const org = 'org-qa', maker = 'maker', reviewer = 'reviewer', memberId = 'member-qa';
const policy: DecimalCalculationPolicy = { id: 'synthetic', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' };
const reliefs = { pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0', owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0', annual_rent_paid: '0', other_claims_evidence_verified: false, rent_claim_evidence_verified: false };
const statutoryInput = { employment_category: 'synthetic', tax_jurisdiction: 'NG-TEST', pension_jurisdiction: 'NG-TEST', current_reliefs: reliefs, relief_evidence_reference: 'synthetic evidence', opening_ytd: { gross_emoluments: '0', paye_withheld: '0', pension_employee_contribution: '0', months_assessed: 0, reliefs, source_period_id: null, opening_evidence_reference: 'synthetic opening balance evidence' } };
const member = { membership_id: memberId, organization_id: org, user_id: 'employee', status: 'active', role_key: 'employee', email: 'employee@example.invalid', first_name: 'Synthetic', last_name: 'Employee' } as OrganizationMemberRosterItem;
const profile = { id: 'profile-qa', organization_id: org, membership_id: memberId, version: 1, employee_reference: 'EMP-QA', employment_status: 'employed', department: null, designation: null, salary_structure: 'fixed', frequency: 'monthly', effective_from: '2026-01-01', eligible: true, basic_salary: '100.00', allowances: [], deductions: [], employer_contributions: [], created_by: maker, created_at: '' } as PayrollCompensationRow;
const basePeriod = { id: 'period-qa', organization_id: org, starts_on: '2026-01-01', ends_on: '2026-01-31', frequency: 'monthly', currency: 'NGN', status: 'draft', revision: 0, decimal_policy: policy, calculation_definition: null, totals: null, snapshot_hash: null, statutory_status: 'not_assessed', statutory_rule_versions: [], approval_instance_id: null, created_by: maker, calculated_by: null, created_at: '', calculated_at: null } as unknown as PayrollPeriodRow;
const ruleBase = { organization_id: org, version: 1, name: 'Synthetic', jurisdiction: 'NG-TEST', effective_from: '2026-01-01', effective_to: null, eligibility: {}, taxable_components: [], pensionable_components: [], excluded_components: [], calculation_order: 100, rounding_policy: policy, source_references: [{ title: 'Synthetic', url: 'https://example.invalid', provision: 'test' }], approval_status: 'approved', created_by: maker, approved_by: reviewer, approval_instance_id: 'approval-qa', created_at: '', approved_at: '' };
const rules = [
  { ...ruleBase, id: 'paye-qa', rule_key: 'paye_qa', category: 'paye', taxable_components: ['basic_salary'], config: { bands: [{ from: '0', to: null, rate_percent: '0' }], minimum_wage_exemption_annual: '0', rent_relief_rate_percent: '0', rent_relief_maximum_annual: '0', withholding_method: 'cumulative_annual_liability' } },
  { ...ruleBase, id: 'pension-qa', rule_key: 'pension_qa', category: 'pension', config: { employee_rate_percent: '0', employer_rate_percent: '0', pensionable_component_keys: ['basic_salary'], eligible_employment_categories: ['synthetic'], excluded_employment_categories: [], employer_funds_employee: false, employer_full_contribution_rate_percent: null, employer_full_minimum_rate_percent: null } },
] as unknown as PayrollStatutoryRuleRow[];

function fixture(month: '2026-01' | '2026-02' = '2026-01') {
  const sourcePeriod = month === '2026-02' ? { ...basePeriod, starts_on: '2026-02-01', ends_on: '2026-02-28' } as PayrollPeriodRow : basePeriod;
  const draft = calculatePayrollDraft(sourcePeriod, [profile], [member], 'Synthetic employer');
  const period = { ...sourcePeriod, status: 'calculated', revision: 1, snapshot_hash: draft.snapshot_hash, totals: draft.totals as unknown as Json, calculation_definition: draft.definition as unknown as Json } as PayrollPeriodRow;
  const inputRow = { id: 'input-qa', organization_id: org, period_id: period.id, membership_id: memberId, version: 1, draft_snapshot_hash: period.snapshot_hash!, input: statutoryInput as unknown as Json, status: 'verified', created_by: maker, verified_by: reviewer, created_at: '', verified_at: '' } as PayrollStatutoryInputRow;
  const state = { period, inputs: [inputRow], rules: structuredClone(rules), sources: [] as ApprovedYtdSource[], committed: null as null | { calculation: { results: Array<{ breakdown: Record<string, string> }> }; inputIds: string[] } };
  const repo = {
    listCompensation: async () => [profile], listPeriods: async () => [state.period], getPeriod: async () => state.period,
    listResults: async () => draft.results.map((result, index) => ({ ...result, id: `result-${index}`, organization_id: org, period_id: period.id, created_at: '' } as PayrollResultRow)),
    listStatutoryRules: async () => state.rules, listStatutoryInputs: async () => state.inputs,
    listApprovedYtdSources: async () => state.sources,
    commitStatutoryCalculation: async (_org: string, _actor: string, _period: PayrollPeriodRow, _ids: string[], inputIds: string[], calculation: { results: Array<{ breakdown: Record<string, string> }> }) => {
      state.committed = { calculation, inputIds };
      return { ...state.period, statutory_status: 'calculated' as const, totals: calculation.results[0].breakdown as unknown as Json };
    },
  } as unknown as PayrollRepository;
  const memberships = { findUserMembershipInOrg: async (user: string, organization: string) => organization === org && [maker, reviewer].includes(user) ? { id: user, organization_id: org, user_id: user, status: 'active', role_key: 'business_admin' } : null, getRoster: async () => [member] } as unknown as MembershipRepository;
  const service = new PayrollService(repo, memberships, { getById: async id => id === org ? { id: org, name: 'Synthetic employer', status: 'active' } as never : null });
  return { service, state, draft };
}

describe('monthly statutory service integration', () => {
  it('recomputes the authoritative draft and commits a verified statutory result', async () => {
    const { service, state } = fixture();
    const result = await service.assessStatutory(maker, org, state.period.id, 1);
    expect(result.statutory_status).toBe('calculated');
    expect(state.committed?.inputIds).toEqual(['input-qa']);
    expect(state.committed?.calculation.results[0].breakdown.net_pay).toBe('100.00');
    expect((state.committed?.calculation.results[0] as { input_snapshot?: { statutory_inputs?: { input_record_id?: string } } }).input_snapshot?.statutory_inputs?.input_record_id).toBe('input-qa');
  });
  it('blocks unverified inputs, unapproved rules and stale draft hashes', async () => {
    const { service, state } = fixture();
    state.inputs[0].status = 'draft';
    await expect(service.assessStatutory(maker, org, state.period.id, 1)).rejects.toThrow(/separately verified/i);
    state.inputs[0].status = 'verified';
    state.rules[0].approval_status = 'pending_approval';
    await expect(service.assessStatutory(maker, org, state.period.id, 1)).rejects.toThrow(/approved paye rule/i);
    state.rules[0].approval_status = 'approved';
    state.period.snapshot_hash = createHash('sha256').update('tampered').digest('hex');
    await expect(service.assessStatutory(maker, org, state.period.id, 1)).rejects.toThrow(/Draft sources changed/i);
    expect(state.committed).toBeNull();
  });
  it('does not silently omit another approved statutory deduction', async () => {
    const { service, state } = fixture();
    state.rules.push({ ...state.rules[0], id: 'extra-qa', rule_key: 'extra_qa', category: 'employee_deduction' });
    await expect(service.assessStatutory(maker, org, state.period.id, 1)).rejects.toThrow(/additional statutory component/i);
    expect(state.committed).toBeNull();
  });
  it('uses approved prior YTD and blocks historical assessment after a later approval', async () => {
    const { service, state } = fixture('2026-02');
    const input = structuredClone(statutoryInput) as { opening_ytd?: typeof statutoryInput.opening_ytd };
    delete input.opening_ytd;
    state.inputs[0].input = input as unknown as Json;
    const january = { ...state.period, id: 'january', starts_on: '2026-01-01', ends_on: '2026-01-31', status: 'approved', statutory_status: 'calculated' } as PayrollPeriodRow;
    const priorResult = { id: 'january-result', organization_id: org, period_id: january.id, membership_id: memberId, input_snapshot: { statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '100.00', cumulative_paye_withheld: '0.00', cumulative_relief_claims: reliefs }, pension: { employee_contribution: '0.00' } } } } as unknown as PayrollResultRow;
    state.sources.push({ period: january, result: priorResult });
    await service.assessStatutory(maker, org, state.period.id, 1);
    expect(state.committed?.calculation.results[0].breakdown.net_pay).toBe('100.00');
    state.committed = null;
    state.sources.push({ period: { ...january, id: 'march', starts_on: '2026-03-01', ends_on: '2026-03-31' }, result: { ...priorResult, id: 'march-result', period_id: 'march' } });
    await expect(service.assessStatutory(maker, org, state.period.id, 1)).rejects.toThrow(/Later approved payroll/i);
    expect(state.committed).toBeNull();
  });
});
