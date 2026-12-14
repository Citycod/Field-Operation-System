import { describe, expect, it } from 'vitest';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import {
  calculateAnnualPaye,
  calculatePension,
  type PayeRuleConfig,
  type PensionRuleConfig,
  type StatutoryRuleVersion,
} from '../statutory-calculations';

// Synthetic fixture only. Rates and relief settings are supplied as a test rule and are not production defaults.
const policy: DecimalCalculationPolicy = {
  id: 'synthetic-test-half-even-2dp', scale: 2, significantDigits: 40,
  rounding: 'half-even', roundingStage: 'result',
};
const sources = [{ title: 'Synthetic authority source', url: 'https://example.gov.ng/rule', provision: 'Synthetic test provision' }];
function payeRule(overrides: Partial<StatutoryRuleVersion<PayeRuleConfig>> = {}): StatutoryRuleVersion<PayeRuleConfig> {
  return {
    id: 'tax-rule-2026', organization_id: 'org-1', version: 1, name: 'Synthetic PAYE', jurisdiction: 'NG-LA',
    category: 'paye', effective_from: '2026-01-01', effective_to: null, status: 'approved', created_by: 'author',
    approved_by: 'reviewer', approval_instance_id: 'approval-1', source_references: sources, rounding_policy: policy,
    config: {
      bands: [
        { from: '0', to: '800000', rate_percent: '0' },
        { from: '800000', to: '3000000', rate_percent: '15' },
        { from: '3000000', to: '12000000', rate_percent: '18' },
        { from: '12000000', to: null, rate_percent: '21' },
      ],
      minimum_wage_exemption_annual: '840000', rent_relief_rate_percent: '20',
      rent_relief_maximum_annual: '500000', withholding_method: 'cumulative_annual_liability',
    },
    ...overrides,
  };
}
const noReliefs = {
  pension_employee_actual: '0', nhf_actual: '0', nhis_actual: '0',
  owner_occupied_mortgage_interest_actual: '0', life_insurance_actual: '0',
  other_claims_evidence_verified: false, annual_rent_paid: '0', rent_claim_evidence_verified: false,
};

describe('approved, effective statutory calculation rules', () => {
  it('uses marginal PAYE bands at exact boundaries', () => {
    const rule = payeRule();
    expect(calculateAnnualPaye(rule, { assessment_year: 2026, effective_date: '2026-01-01', annual_gross_emoluments: '800000', reliefs: noReliefs }).annual_paye).toBe('0.00');
    expect(calculateAnnualPaye(rule, { assessment_year: 2026, effective_date: '2026-01-01', annual_gross_emoluments: '3000000', reliefs: noReliefs }).annual_paye).toBe('330000.00');
    expect(calculateAnnualPaye(rule, { assessment_year: 2026, effective_date: '2026-01-01', annual_gross_emoluments: '3000000.01', reliefs: noReliefs }).annual_paye).toBe('330000.00');
  });

  it('honors the configured minimum-wage exemption threshold without hardcoding the wage amount', () => {
    const rule = payeRule();
    expect(calculateAnnualPaye(rule, { assessment_year: 2026, effective_date: '2026-12-31', annual_gross_emoluments: '840000', reliefs: noReliefs }).annual_paye).toBe('0.00');
    expect(calculateAnnualPaye(rule, { assessment_year: 2026, effective_date: '2026-12-31', annual_gross_emoluments: '840000.01', reliefs: noReliefs }).annual_paye).toBe('6000.00');
  });

  it('applies actual, documented deductions and the configured capped rent relief', () => {
    const rule = payeRule();
    const result = calculateAnnualPaye(rule, {
      assessment_year: 2026, effective_date: '2026-06-30', annual_gross_emoluments: '4800000',
      reliefs: { ...noReliefs, pension_employee_actual: '100000', other_claims_evidence_verified: true,
        annual_rent_paid: '3000000', rent_claim_evidence_verified: true },
    });
    expect(result.reliefs.pension_employee_actual).toBe('100000');
    expect(result.reliefs.rent_relief).toBe('500000.00');
    expect(result.chargeable_income).toBe('4200000.00');
    expect(result.annual_paye).toBe('546000.00');
    expect(result.rule_id).toBe(rule.id);
    expect(result.rule_version).toBe(1);
  });

  it('rejects unverified, unapproved, self-approved and out-of-effective-date rules', () => {
    const input = { assessment_year: 2026, effective_date: '2026-06-30', annual_gross_emoluments: '4000000', reliefs: { ...noReliefs, annual_rent_paid: '1000000' } };
    expect(() => calculateAnnualPaye(payeRule(), input)).toThrow(/verified tenant/i);
    expect(() => calculateAnnualPaye(payeRule({ status: 'pending_approval' }), { ...input, reliefs: noReliefs })).toThrow(/not approved/i);
    expect(() => calculateAnnualPaye(payeRule({ approved_by: 'author' }), { ...input, reliefs: noReliefs })).toThrow(/not approved/i);
    expect(() => calculateAnnualPaye(payeRule({ effective_to: '2026-03-31' }), { ...input, effective_date: '2026-04-01', reliefs: noReliefs })).toThrow(/effective date/i);
  });

  it('rejects incomplete, noncontiguous and non-decimal band configurations', () => {
    const badConfig: PayeRuleConfig = { ...payeRule().config, bands: [
      { from: '0', to: '100', rate_percent: '10' }, { from: '101', to: null, rate_percent: '20' },
    ] };
    expect(() => calculateAnnualPaye(payeRule({ config: badConfig }), { assessment_year: 2026, effective_date: '2026-06-30', annual_gross_emoluments: '200', reliefs: noReliefs })).toThrow(/contiguous/i);
  });

  it('calculates pension from explicitly classified components and separates employer cost from employee deduction', () => {
    const rule: StatutoryRuleVersion<PensionRuleConfig> = {
      id: 'pension-test', organization_id: 'org-1', version: 4, name: 'Synthetic pension', jurisdiction: 'NG-FED', category: 'pension',
      effective_from: '2026-01-01', effective_to: null, status: 'approved', created_by: 'author', approved_by: 'reviewer',
      approval_instance_id: 'approval-2', source_references: sources, rounding_policy: policy,
      config: {
        employee_rate_percent: '8', employer_rate_percent: '10', pensionable_component_keys: ['basic', 'housing'],
        eligible_employment_categories: ['private_cps'], excluded_employment_categories: ['exempt'],
        employer_funds_employee: false, employer_full_contribution_rate_percent: null, employer_full_minimum_rate_percent: null,
      },
    };
    const result = calculatePension(rule, { effective_date: '2026-02-28', employment_category: 'private_cps', components: [
      { key: 'basic', monthly_amount: '100000.05' }, { key: 'housing', monthly_amount: '20000.10' }, { key: 'bonus', monthly_amount: '70000' },
    ] });
    expect(result.pensionable_emoluments).toBe('120000.15');
    expect(result.employee_contribution).toBe('9600.01');
    expect(result.employer_contribution).toBe('12000.02');
    expect(result.employer_total_contribution).toBe('12000.02');
  });

  it('does not charge excluded employment categories and requires a separately approved full-funding rule', () => {
    const rule: StatutoryRuleVersion<PensionRuleConfig> = {
      id: 'pension-test', organization_id: 'org-1', version: 4, name: 'Synthetic pension', jurisdiction: 'NG-FED', category: 'pension',
      effective_from: '2026-01-01', effective_to: null, status: 'approved', created_by: 'author', approved_by: 'reviewer', approval_instance_id: 'approval-2',
      source_references: sources, rounding_policy: policy,
      config: { employee_rate_percent: '8', employer_rate_percent: '10', pensionable_component_keys: ['basic'], eligible_employment_categories: ['private_cps'],
        excluded_employment_categories: ['exempt'], employer_funds_employee: true, employer_full_contribution_rate_percent: '20', employer_full_minimum_rate_percent: '20' },
    };
    const eligible = calculatePension(rule, { effective_date: '2026-02-28', employment_category: 'private_cps', components: [{ key: 'basic', monthly_amount: '100000' }] });
    expect(eligible.employee_contribution).toBe('0.00');
    expect(eligible.employer_contribution).toBe('20000.00');
    const exempt = calculatePension(rule, { effective_date: '2026-02-28', employment_category: 'exempt', components: [{ key: 'basic', monthly_amount: '100000' }] });
    expect(exempt.eligible).toBe(false);
    expect(exempt.employee_contribution).toBe('0.00');
    expect(exempt.employer_contribution).toBe('0.00');
    expect(() => calculatePension({ ...rule, config: { ...rule.config, employer_full_minimum_rate_percent: null } }, { effective_date: '2026-02-28', employment_category: 'private_cps', components: [{ key: 'basic', monthly_amount: '100000' }] })).toThrow(/approved rate/i);
  });
});
