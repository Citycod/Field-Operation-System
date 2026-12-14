import {
  compareDecimalInputs,
  evaluateAdvancedExpression,
  type DecimalCalculationPolicy,
  validateDecimalPolicy,
} from '@field/form-engine';

export type StatutoryCategory = 'paye' | 'pension' | 'employee_deduction' | 'employer_contribution';
export type StatutoryRuleStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'retired';

export interface StatutoryRuleVersion<TConfig = unknown> {
  id: string;
  organization_id: string;
  version: number;
  name: string;
  jurisdiction: string;
  category: StatutoryCategory;
  effective_from: string;
  effective_to: string | null;
  status: StatutoryRuleStatus;
  created_by: string;
  approved_by: string | null;
  approval_instance_id: string | null;
  source_references: Array<{ title: string; url: string; provision: string }>;
  rounding_policy: DecimalCalculationPolicy;
  config: TConfig;
}

export interface TaxBand {
  /** Inclusive start of this bracket in annual chargeable income. */
  from: string;
  /** Exclusive upper boundary; null means unbounded. */
  to: string | null;
  rate_percent: string;
}

export interface PayeRuleConfig {
  bands: TaxBand[];
  minimum_wage_exemption_annual: string;
  rent_relief_rate_percent: string;
  rent_relief_maximum_annual: string;
  /** Withholding treatment is explicit because guidance requires YTD records but does not settle every payroll's monthly projection inputs. */
  withholding_method: 'cumulative_annual_liability' | 'annualized_current_period';
  /** Required only when cumulative liability falls below tax already withheld. */
  negative_tax_adjustment?: 'refund_in_current_period';
}

export interface PayeReliefClaims {
  pension_employee_actual: string;
  nhf_actual: string;
  nhis_actual: string;
  owner_occupied_mortgage_interest_actual: string;
  life_insurance_actual: string;
  other_claims_evidence_verified: boolean;
  annual_rent_paid: string;
  rent_claim_evidence_verified: boolean;
}

export interface AnnualPayeInput {
  assessment_year: number;
  effective_date: string;
  annual_gross_emoluments: string;
  reliefs: PayeReliefClaims;
}

export interface AnnualPayeResult {
  gross_emoluments: string;
  reliefs: Record<string, string>;
  chargeable_income: string;
  annual_paye: string;
  rule_id: string;
  rule_version: number;
  source_references: StatutoryRuleVersion['source_references'];
  calculation_policy: DecimalCalculationPolicy;
}

export interface PensionRuleConfig {
  employee_rate_percent: string;
  employer_rate_percent: string;
  /** Explicitly classifies compensation keys. There is no implicit treatment of every allowance as pensionable. */
  pensionable_component_keys: string[];
  eligible_employment_categories: string[];
  excluded_employment_categories: string[];
  employer_funds_employee: boolean;
  employer_full_contribution_rate_percent: string | null;
  employer_full_minimum_rate_percent: string | null;
}

export interface PensionInput {
  effective_date: string;
  employment_category: string;
  components: Array<{ key: string; monthly_amount: string }>;
}

export interface PensionResult {
  pensionable_emoluments: string;
  employee_contribution: string;
  employer_contribution: string;
  employer_total_contribution: string;
  eligible: boolean;
  rule_id: string;
  rule_version: number;
  source_references: StatutoryRuleVersion['source_references'];
  calculation_policy: DecimalCalculationPolicy;
}

function invalid(message: string): never {
  throw new Error(`PAYROLL_STATUTORY_INVALID: ${message}`);
}

function decimal(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 128 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    return invalid(`${label} must be a nonnegative decimal string.`);
  }
  return value;
}

function evaluate(expression: string, values: Record<string, string>, policy: DecimalCalculationPolicy): string {
  return evaluateAdvancedExpression(expression, (ref) => values[ref], policy);
}

function effective(rule: StatutoryRuleVersion, date: string): void {
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (rule.status !== 'approved' || !rule.approved_by || rule.approved_by === rule.created_by || !rule.approval_instance_id) {
    return invalid('This statutory rule version is not approved by a separate reviewer.');
  }
  if (!validDate(date) || !validDate(rule.effective_from) || (rule.effective_to !== null && !validDate(rule.effective_to)) ||
    (rule.effective_to !== null && rule.effective_to < rule.effective_from) || date < rule.effective_from || (rule.effective_to !== null && date > rule.effective_to)) {
    return invalid('No approved statutory rule version covers the requested effective date.');
  }
  if (!Number.isInteger(rule.version) || rule.version < 1 || typeof rule.jurisdiction !== 'string' || !rule.jurisdiction.trim() ||
    !Array.isArray(rule.source_references) || !rule.source_references.length || rule.source_references.some((s) => !s.title || !/^https:\/\//.test(s.url) || !s.provision)) {
    return invalid('An approved rule requires jurisdiction and traceable source references.');
  }
  try { validateDecimalPolicy(rule.rounding_policy); } catch { return invalid('An approved statutory rule requires an explicit decimal rounding policy.'); }
}

function validateBands(bands: TaxBand[]): void {
  if (!Array.isArray(bands) || bands.length < 1 || bands.length > 32) return invalid('Tax rules require 1–32 bands.');
  let previousTo = '0';
  bands.forEach((band, index) => {
    const from = decimal(band.from, 'Band lower boundary');
    const rate = decimal(band.rate_percent, 'Band rate');
    if (compareDecimalInputs(from, previousTo) !== 0 || compareDecimalInputs(rate, '100') > 0) return invalid('Tax bands must be contiguous, ordered and use rates from 0 to 100 percent.');
    if (band.to !== null) {
      const to = decimal(band.to, 'Band upper boundary');
      if (compareDecimalInputs(to, from) <= 0) return invalid('Tax band upper boundary must exceed lower boundary.');
      previousTo = to;
      if (index === bands.length - 1) return invalid('The final tax band must be unbounded.');
    } else if (index !== bands.length - 1) return invalid('Only the final tax band may be unbounded.');
  });
  if (bands[bands.length - 1]?.to !== null) return invalid('The final tax band must be unbounded.');
}

/** Annual PAYE engine. It requires an approved, effective rule and documented relief inputs. It does not infer a monthly withholding schedule. */
export function calculateAnnualPaye(
  rule: StatutoryRuleVersion<PayeRuleConfig>,
  input: AnnualPayeInput,
): AnnualPayeResult {
  effective(rule, input.effective_date);
  if (rule.category !== 'paye') return invalid('A PAYE calculation requires a PAYE rule.');
  if (!Number.isInteger(input.assessment_year) || String(input.assessment_year) !== input.effective_date.slice(0, 4)) return invalid('Assessment year must match the effective payment year.');
  validateBands(rule.config.bands);
  const policy = rule.rounding_policy;
  const gross = decimal(input.annual_gross_emoluments, 'Annual gross emoluments');
  const threshold = decimal(rule.config.minimum_wage_exemption_annual, 'Minimum-wage exemption');
  const rate = decimal(rule.config.rent_relief_rate_percent, 'Rent relief rate');
  const rentMaximum = decimal(rule.config.rent_relief_maximum_annual, 'Rent relief cap');
  if (compareDecimalInputs(rate, '100') > 0) return invalid('Rent relief rate cannot exceed 100 percent.');
  const claims = input.reliefs;
  const rentPaid = decimal(claims.annual_rent_paid, 'Annual rent');
  const otherClaims = [claims.pension_employee_actual, claims.nhf_actual, claims.nhis_actual,
    claims.owner_occupied_mortgage_interest_actual, claims.life_insurance_actual];
  if (otherClaims.some((claim) => decimal(claim, 'Relief claim') !== '0') && !claims.other_claims_evidence_verified) return invalid('Relief claims require verified contribution or payment evidence.');
  if (compareDecimalInputs(rentPaid, '0') > 0 && !claims.rent_claim_evidence_verified) return invalid('Rent relief requires verified tenant, property and payment evidence.');
  const rentPercent = evaluate(`(${rentPaid} * ${rate}) / 100`, {}, policy);
  const rentRelief = evaluate(`MIN(${rentPercent}, ${rentMaximum})`, {}, policy);
  const reliefs: Record<string, string> = {
    pension_employee_actual: decimal(claims.pension_employee_actual, 'Pension deduction'),
    nhf_actual: decimal(claims.nhf_actual, 'NHF deduction'),
    nhis_actual: decimal(claims.nhis_actual, 'NHIS deduction'),
    owner_occupied_mortgage_interest_actual: decimal(claims.owner_occupied_mortgage_interest_actual, 'Mortgage interest deduction'),
    life_insurance_actual: decimal(claims.life_insurance_actual, 'Life insurance relief'),
    rent_relief: rentRelief,
  };
  const totalReliefs = evaluate(`SUM(${Object.values(reliefs).join(',')})`, {}, policy);
  const chargeable = evaluate(`MAX(${gross} - ${totalReliefs}, 0)`, {}, policy);
  let tax = evaluate('0 + 0', {}, policy);
  if (compareDecimalInputs(gross, threshold) > 0) {
    for (const band of rule.config.bands) {
      const from = decimal(band.from, 'Band lower boundary');
      const cap = band.to === null ? null : decimal(band.to, 'Band upper boundary');
      const ratePercent = decimal(band.rate_percent, 'Band rate');
      const amount = cap === null
        ? evaluate(`MAX(${chargeable} - ${from}, 0)`, {}, policy)
        : evaluate(`MIN(MAX(${chargeable} - ${from}, 0), ${evaluate(`${cap} - ${from}`, {}, policy)})`, {}, policy);
      const bandTax = evaluate(`(${amount} * ${ratePercent}) / 100`, {}, policy);
      tax = evaluate(`${tax} + ${bandTax}`, {}, policy);
    }
  }
  return {
    gross_emoluments: gross,
    reliefs,
    chargeable_income: chargeable,
    annual_paye: tax,
    rule_id: rule.id,
    rule_version: rule.version,
    source_references: structuredClone(rule.source_references),
    calculation_policy: structuredClone(policy),
  };
}

/** Pension calculation accepts only an approved, effective, employee-specific base classification. */
export function calculatePension(
  rule: StatutoryRuleVersion<PensionRuleConfig>,
  input: PensionInput,
): PensionResult {
  effective(rule, input.effective_date);
  if (rule.category !== 'pension') return invalid('A pension calculation requires a pension rule.');
  const config = rule.config;
  if (!Array.isArray(config.pensionable_component_keys) || !Array.isArray(config.eligible_employment_categories) || !Array.isArray(config.excluded_employment_categories)) {
    return invalid('Pensionable components and employee eligibility categories must be explicitly configured.');
  }
  const eligible = config.eligible_employment_categories.includes(input.employment_category) && !config.excluded_employment_categories.includes(input.employment_category);
  const included = new Set(config.pensionable_component_keys);
  const components = input.components.filter((component) => included.has(component.key));
  const base = components.length
    ? evaluate(`SUM(${components.map((c) => decimal(c.monthly_amount, 'Pensionable component')).join(',')})`, {}, rule.rounding_policy)
    : '0';
  const employeeRate = decimal(config.employee_rate_percent, 'Employee pension rate');
  const employerRate = decimal(config.employer_rate_percent, 'Employer pension rate');
  if (compareDecimalInputs(employeeRate, '100') > 0 || compareDecimalInputs(employerRate, '100') > 0) return invalid('Pension rates cannot exceed 100 percent.');
  let employerRateApplied = employerRate;
  if (config.employer_funds_employee) {
    if (!config.employer_full_contribution_rate_percent || !config.employer_full_minimum_rate_percent) return invalid('Full-employer funding requires its approved rate and legal minimum.');
    employerRateApplied = decimal(config.employer_full_contribution_rate_percent, 'Full-employer pension rate');
    const fullRateMinimum = decimal(config.employer_full_minimum_rate_percent, 'Full-employer minimum pension rate');
    if (compareDecimalInputs(employerRateApplied, '100') > 0 || compareDecimalInputs(employerRateApplied, employerRate) < 0 || compareDecimalInputs(employerRateApplied, fullRateMinimum) < 0) {
      return invalid('Full-employer pension rate is below the approved minimum or ordinary employer rate.');
    }
  }
  const zero = evaluate('0 + 0', {}, rule.rounding_policy);
  const employee = eligible && !config.employer_funds_employee ? evaluate(`(${base} * ${employeeRate}) / 100`, {}, rule.rounding_policy) : zero;
  const employer = eligible ? evaluate(`(${base} * ${employerRateApplied}) / 100`, {}, rule.rounding_policy) : zero;
  const total = employer;
  return {
    pensionable_emoluments: base,
    employee_contribution: employee,
    employer_contribution: employer,
    employer_total_contribution: total,
    eligible,
    rule_id: rule.id,
    rule_version: rule.version,
    source_references: structuredClone(rule.source_references),
    calculation_policy: structuredClone(rule.rounding_policy),
  };
}
