import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import type { PayrollPeriodRow, PayrollResultRow } from '@field/types';
import type { PayrollDraftResult } from '../contracts';
import type { MonthlyStatutoryEmployeeInput, MonthlyEmployeeStatutoryRules } from '../monthly-statutory';
import { calculateMonthlyStatutoryPayroll, resolveApprovedPayeYtd } from '../monthly-statutory';

const policy: DecimalCalculationPolicy = { id: 'synthetic', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' };
const period = { id: 'period-2', organization_id: 'org', starts_on: '2026-02-01', ends_on: '2026-02-28', frequency: 'monthly', currency: 'NGN', status: 'calculated', revision: 4, decimal_policy: policy, calculation_definition: null, totals: null, snapshot_hash: null, statutory_status: 'not_assessed', statutory_rule_versions: [], approval_instance_id: null, created_by: 'admin', calculated_by: 'admin', created_at: '', calculated_at: null } as unknown as PayrollPeriodRow;
const reliefs = { pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0', owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0', other_claims_evidence_verified: false, annual_rent_paid: '0', rent_claim_evidence_verified: false };
const rules: MonthlyEmployeeStatutoryRules = {
  paye: { id: 'paye-1', organization_id: 'org', version: 1, name: 'Synthetic PAYE', jurisdiction: 'NG-TEST', category: 'paye', effective_from: '2026-01-01', effective_to: null, status: 'approved', created_by: 'maker', approved_by: 'reviewer', approval_instance_id: 'approval-paye', source_references: [{ title: 'Synthetic source', url: 'https://example.invalid', provision: 'test' }], rounding_policy: policy, taxable_component_keys: ['basic_salary', 'housing'], excluded_component_keys: [], config: { bands: [{ from: '0', to: '800000', rate_percent: '0' }, { from: '800000', to: '3000000', rate_percent: '15' }, { from: '3000000', to: null, rate_percent: '18' }], minimum_wage_exemption_annual: '0', rent_relief_rate_percent: '20', rent_relief_maximum_annual: '500000', withholding_method: 'cumulative_annual_liability' } },
  pension: { id: 'pension-1', organization_id: 'org', version: 1, name: 'Synthetic pension', jurisdiction: 'NG-FED', category: 'pension', effective_from: '2026-01-01', effective_to: null, status: 'approved', created_by: 'maker', approved_by: 'reviewer', approval_instance_id: 'approval-pension', source_references: [{ title: 'Synthetic source', url: 'https://example.invalid', provision: 'test' }], rounding_policy: policy, config: { employee_rate_percent: '8', employer_rate_percent: '10', pensionable_component_keys: ['basic_salary', 'housing'], eligible_employment_categories: ['private_test'], excluded_employment_categories: [], employer_funds_employee: false, employer_full_contribution_rate_percent: null, employer_full_minimum_rate_percent: null } },
};
const input: MonthlyStatutoryEmployeeInput = {
  employment_category: 'private_test', tax_jurisdiction: 'NG-TEST', current_reliefs: { ...reliefs }, relief_evidence_reference: 'no claims declared',
  opening_ytd: { gross_emoluments: '2900000', reliefs: { ...reliefs }, paye_withheld: '320000', source_period_id: 'period-1', opening_evidence_reference: 'previous approved payroll' },
};
const draft: PayrollDraftResult = {
  membership_id: 'member-1', compensation_id: 'comp-1',
  input_snapshot: { profile: { basic_salary: '100000', allowances: [{ key: 'housing', label: 'Housing', amount: '20000' }] } },
  breakdown: { basic: '100000.00', allowances: '20000.00', gross: '120000.00', deductions: '0.00', employer_contributions: '5000.00', draft_taxable: '120000.00', draft_net: '120000.00', employer_cost: '125000.00' },
};
function run(overrides: Partial<MonthlyStatutoryEmployeeInput> = {}, rulesOverride = rules) {
  return calculateMonthlyStatutoryPayroll({ period, draftResults: [draft], policies: { 'member-1': { ...input, ...overrides } }, rules: { 'member-1': rulesOverride }, calculationPolicy: policy, snapshotHash: () => 'a'.repeat(64) });
}

describe('monthly statutory payroll pipeline', () => {
  it('calculates the three owner-provided January TEST salaries with the explicit annualized rule', () => {
    const january = { ...period, id: 'TEST-january', starts_on: '2026-01-01', ends_on: '2026-01-31' } as PayrollPeriodRow;
    const testRules: MonthlyEmployeeStatutoryRules = { paye: { ...rules.paye, jurisdiction: 'NG-TEST-2026', taxable_component_keys: ['basic_salary', 'housing', 'transport'], config: {
      ...rules.paye.config, bands: [
        { from: '0', to: '800000', rate_percent: '0' }, { from: '800000', to: '3000000', rate_percent: '15' },
        { from: '3000000', to: '12000000', rate_percent: '18' }, { from: '12000000', to: '25000000', rate_percent: '21' },
        { from: '25000000', to: '50000000', rate_percent: '23' }, { from: '50000000', to: null, rate_percent: '25' },
      ], withholding_method: 'annualized_current_period',
    } }, pension: { ...rules.pension, jurisdiction: 'NG-TEST-2026', config: { ...rules.pension.config, pensionable_component_keys: ['basic_salary', 'housing', 'transport'] } } };
    const salaries = [
      { name: 'A', basic: '60000', housing: '20000', transport: '10000', pension: '7200.00', paye: '2420.00', net: '80380.00' },
      { name: 'B', basic: '300000', housing: '100000', transport: '50000', pension: '36000.00', paye: '57020.00', net: '356980.00' },
      { name: 'C', basic: '1500000', housing: '600000', transport: '400000', pension: '200000.00', paye: '439833.33', net: '1860166.67' },
    ];
    const drafts = salaries.map(row => ({ membership_id: `TEST-${row.name}`, compensation_id: `TEST-comp-${row.name}`,
      input_snapshot: { profile: { basic_salary: row.basic, allowances: [{ key: 'housing', label: 'Housing', amount: row.housing }, { key: 'transport', label: 'Transport', amount: row.transport }] } },
      breakdown: { basic: row.basic, allowances: new Decimal(row.housing).plus(row.transport).toString(), gross: new Decimal(row.basic).plus(row.housing).plus(row.transport).toString(), deductions: '0', employer_contributions: '0', draft_taxable: new Decimal(row.basic).plus(row.housing).plus(row.transport).toString(), draft_net: new Decimal(row.basic).plus(row.housing).plus(row.transport).toString(), employer_cost: new Decimal(row.basic).plus(row.housing).plus(row.transport).toString() },
    })) as PayrollDraftResult[];
    const policies = Object.fromEntries(salaries.map(row => [`TEST-${row.name}`, { ...input, tax_jurisdiction: 'NG-TEST-2026', pension_jurisdiction: 'NG-TEST-2026', current_reliefs: { ...reliefs, pension_employee_actual: row.pension, other_claims_evidence_verified: true }, opening_ytd: { gross_emoluments: '0', reliefs: { ...reliefs }, paye_withheld: '0', source_period_id: null, opening_evidence_reference: 'TEST verified zero opening YTD' } }]));
    const perEmployeeRules = Object.fromEntries(salaries.map(row => [`TEST-${row.name}`, testRules]));
    const result = calculateMonthlyStatutoryPayroll({ period: january, draftResults: drafts, policies, rules: perEmployeeRules, calculationPolicy: policy, snapshotHash: () => 'a'.repeat(64) });
    for (const row of salaries) {
      const actual = result.results.find(item => item.membership_id === `TEST-${row.name}`)!;
      expect(actual.breakdown.employee_pension).toBe(row.pension);
      expect(actual.breakdown.paye).toBe(row.paye);
      expect(actual.breakdown.net_pay).toBe(row.net);
    }
  });
  it('reconciles cumulative PAYE, pension, net pay, employer cost and the employee audit snapshot', () => {
    const result = run();
    expect(result.results[0].breakdown.paye).toBe('13600.00');
    expect(result.results[0].breakdown.employee_pension).toBe('9600.00');
    expect(result.results[0].breakdown.employer_pension).toBe('12000.00');
    expect(result.results[0].breakdown.net_pay).toBe('96800.00');
    expect(result.results[0].breakdown.employer_cost).toBe('137000.00');
    expect((result.results[0].input_snapshot as Record<string, unknown>).statutory).toMatchObject({ status: 'calculated', paye: { source_period_id: 'period-1', current_period_withholding: '13600.00' } });
    expect(result.totals.paye).toBe('13600.00');
  });
  it('blocks absent YTD instead of silently using zero', () => {
    expect(() => run({ opening_ytd: undefined })).toThrow(/year-to-date opening inputs are required/i);
  });
  it('blocks an unapproved or expired rule and an unclassified earnings component', () => {
    expect(() => run({}, { ...rules, paye: { ...rules.paye, status: 'pending_approval' } })).toThrow(/approved paye rule/i);
    expect(() => run({}, { ...rules, pension: { ...rules.pension, effective_to: '2026-01-31' } })).toThrow(/approved pension rule/i);
    expect(() => run({}, { ...rules, paye: { ...rules.paye, taxable_component_keys: ['basic_salary'], excluded_component_keys: [] } })).toThrow(/classify earning component/i);
  });
  it('rejects annualized withholding outside its verified January opening and unresolved cumulative refunds', () => {
    expect(() => run({}, { ...rules, paye: { ...rules.paye, config: { ...rules.paye.config, withholding_method: 'annualized_current_period' } } })).toThrow(/only for January with independently verified zero opening YTD/i);
    expect(() => run({ opening_ytd: { ...input.opening_ytd!, gross_emoluments: '1000000', paye_withheld: '400000' } })).toThrow(/refund\/credit treatment/i);
  });
  it('derives YTD from the latest approved statutory result and rejects duplicate or foreign sources', () => {
    const january = { ...period, id: 'period-1', starts_on: '2026-01-01', ends_on: '2026-01-31', status: 'approved', statutory_status: 'calculated' } as PayrollPeriodRow;
    const priorResult = { organization_id: 'org', period_id: january.id, membership_id: 'member-1', input_snapshot: {
      statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '2900000', cumulative_paye_withheld: '320000', cumulative_relief_claims: reliefs } },
    } } as unknown as PayrollResultRow;
    const source = { period: january, result: priorResult };
    expect(resolveApprovedPayeYtd('org', 'member-1', period, [source])).toMatchObject({ gross_emoluments: '2900000', paye_withheld: '320000', source_period_id: 'period-1' });
    expect(resolveApprovedPayeYtd('org', 'member-1', period, [{ period: { ...january, status: 'finalized' }, result: priorResult }])).toMatchObject({ gross_emoluments: '2900000', paye_withheld: '320000', source_period_id: 'period-1' });
    expect(() => resolveApprovedPayeYtd('org', 'member-1', period, [source, source])).toThrow(/duplicate/i);
    expect(() => resolveApprovedPayeYtd('org', 'member-1', period, [{ ...source, result: { ...priorResult, organization_id: 'other' } }])).toThrow(/tenant/i);
  });
  it('rejects incomplete or decreasing approved YTD history', () => {
    const january = { ...period, id: 'period-1', starts_on: '2026-01-01', ends_on: '2026-01-31', status: 'approved', statutory_status: 'calculated' } as PayrollPeriodRow;
    const januaryResult = { organization_id: 'org', period_id: january.id, membership_id: 'member-1', input_snapshot: {
      statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '1000', cumulative_paye_withheld: '100', cumulative_relief_claims: reliefs } },
    } } as unknown as PayrollResultRow;
    const march = { ...period, id: 'period-3', starts_on: '2026-03-01', ends_on: '2026-03-31' } as PayrollPeriodRow;
    const february = { ...period, status: 'approved', statutory_status: 'calculated' } as PayrollPeriodRow;
    const februaryResult = { ...januaryResult, period_id: february.id, input_snapshot: {
      statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '900', cumulative_paye_withheld: '110', cumulative_relief_claims: reliefs } },
    } } as PayrollResultRow;
    expect(() => resolveApprovedPayeYtd('org', 'member-1', march, [{ period: january, result: januaryResult }, { period: february, result: februaryResult }])).toThrow(/gross decreases/i);
    const lowerWithholding = { ...februaryResult, input_snapshot: {
      statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '1100', cumulative_paye_withheld: '90', cumulative_relief_claims: reliefs } },
    } } as PayrollResultRow;
    expect(() => resolveApprovedPayeYtd('org', 'member-1', march, [{ period: january, result: januaryResult }, { period: february, result: lowerWithholding }])).toThrow(/PAYE decreases/i);
    const approvedRefund = { ...februaryResult, input_snapshot: { statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '1100', cumulative_paye_withheld: '90', cumulative_relief_claims: reliefs, prior_paye_withheld: '100', current_period_withholding: '-10', negative_tax_adjustment: 'refund_in_current_period', calculation_policy: policy } } } } as unknown as PayrollResultRow;
    expect(resolveApprovedPayeYtd('org', 'member-1', march, [{ period: january, result: januaryResult }, { period: february, result: approvedRefund }])).toMatchObject({ paye_withheld: '90' });
    const missing = { ...januaryResult, input_snapshot: { statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '1000', cumulative_paye_withheld: '100' } } } } as PayrollResultRow;
    expect(() => resolveApprovedPayeYtd('org', 'member-1', period, [{ period: january, result: missing }])).toThrow(/relief breakdown/i);
    const invalidRelief = { ...januaryResult, input_snapshot: { statutory: { status: 'calculated', paye: { cumulative_gross_emoluments: '1000', cumulative_paye_withheld: '100', cumulative_relief_claims: { ...reliefs, nhf_actual: 'invalid' } } } } } as PayrollResultRow;
    expect(() => resolveApprovedPayeYtd('org', 'member-1', period, [{ period: january, result: invalidRelief }])).toThrow(/Approved YTD nhf_actual/i);
  });
});
