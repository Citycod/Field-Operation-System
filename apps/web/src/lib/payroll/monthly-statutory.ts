import {
  compareDecimalInputs,
  evaluateAdvancedExpression,
  type DecimalCalculationPolicy,
  validateDecimalPolicy,
} from '@field/form-engine';
import type { Json, PayrollPeriodRow, PayrollResultRow } from '@field/types';
import type { PayrollDraftResult } from './contracts';
import {
  calculateAnnualPaye,
  calculatePension,
  type PayeReliefClaims,
  type PayeRuleConfig,
  type PensionRuleConfig,
  type StatutoryRuleVersion,
} from './statutory-calculations';

export interface MonthlyPayeYtd {
  /** Cumulative taxable gross before reliefs, through the previous approved payroll. */
  gross_emoluments: string;
  /** Cumulative actual eligible relief claims through the previous approved payroll. */
  reliefs: PayeReliefClaims;
  /** PAYE withheld or repaid through the previous approved payroll. */
  paye_withheld: string;
  /** Actual employee pension paid through the previous assessed period. */
  pension_employee_contribution: string;
  /** Number of payroll months represented by this balance in the tax year. */
  months_assessed: number;
  source_period_id: string | null;
  opening_evidence_reference: string | null;
}

/** Read from tenant-scoped, approved payroll records by the server repository. */
export interface ApprovedYtdSource {
  period: PayrollPeriodRow;
  result: PayrollResultRow;
}

/**
 * Find the one authoritative prior cumulative snapshot in the current tax year.
 * Corrections to an earlier month require reopening the later approved history,
 * so this resolver rejects a run when later approved periods already exist.
 */
export function resolveApprovedPayeYtd(
  organizationId: string,
  membershipId: string,
  target: PayrollPeriodRow,
  sources: ApprovedYtdSource[],
): MonthlyPayeYtd | null {
  if (target.organization_id !== organizationId) fail('Payroll period belongs to another organization.');
  const taxYear = target.starts_on.slice(0, 4);
  const seenPeriods = new Set<string>();
  const prior: ApprovedYtdSource[] = [];
  for (const source of sources) {
    const { period, result } = source;
    if (period.organization_id !== organizationId || result.organization_id !== organizationId ||
      result.period_id !== period.id || result.membership_id !== membershipId) fail('Invalid tenant or employee scope in a YTD source.');
    if (period.id === target.id) fail('The current payroll period cannot supply its own YTD values.');
    if (period.starts_on.slice(0, 4) !== taxYear) continue;
    if (!['approved', 'finalized'].includes(period.status) || period.statutory_status !== 'calculated') fail('YTD sources must be approved statutory payroll periods.');
    if (seenPeriods.has(period.id)) fail('Duplicate approved YTD payroll period.');
    seenPeriods.add(period.id);
    if (period.starts_on > target.starts_on) fail('A later approved payroll period blocks historical recalculation.');
    if (period.starts_on === target.starts_on) fail('Another approved payroll exists for the same month.');
    prior.push(source);
  }
  if (!prior.length) return null;
  prior.sort((a, b) => a.period.starts_on.localeCompare(b.period.starts_on));
  let previousGross: string | null = null;
  let previousWithheld: string | null = null;
  let latestGross = '0';
  let latestWithheld = '0';
  let latestReliefs: PayeReliefClaims | null = null;
  let latestPension = '0';
  let latestMonths = 0;
  for (const source of prior) {
    const snapshot = source.result.input_snapshot;
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) fail('Approved YTD snapshot is missing.');
    const statutory = (snapshot as Record<string, unknown>).statutory;
    if (!statutory || typeof statutory !== 'object' || Array.isArray(statutory) || (statutory as Record<string, unknown>).status !== 'calculated') fail('Approved YTD statutory snapshot is invalid.');
    const paye = (statutory as Record<string, unknown>).paye;
    if (!paye || typeof paye !== 'object' || Array.isArray(paye)) fail('Approved YTD PAYE snapshot is missing.');
    const values = paye as Record<string, unknown>;
    const gross = decimal(values.cumulative_gross_emoluments, 'Approved YTD gross');
    const withheld = decimal(values.cumulative_paye_withheld, 'Approved YTD PAYE withheld');
    const reliefs = values.cumulative_relief_claims as PayeReliefClaims | undefined;
    if (!reliefs || reliefKeys.some((key) => typeof reliefs[key] !== 'string')) fail('Approved YTD relief breakdown is incomplete.');
    for (const key of reliefKeys) decimal(reliefs[key], `Approved YTD ${key}`);
    const statutoryPension = (statutory as Record<string, unknown>).pension;
    if (!statutoryPension || typeof statutoryPension !== 'object' || Array.isArray(statutoryPension)) fail('Approved YTD pension snapshot is missing.');
    const pensionValues = statutoryPension as Record<string, unknown>;
    const cumulativePension = pensionValues.cumulative_employee_contribution;
    if (cumulativePension !== undefined) {
      const value = decimal(cumulativePension, 'Approved YTD pension');
      if (compareDecimalInputs(value, latestPension) < 0) fail('Approved YTD pension decreases across periods.');
      latestPension = value;
    } else if (source.period.starts_on.slice(5, 7) === '01') {
      // January snapshots created before YTD support stored only the current pension.
      latestPension = decimal(pensionValues.employee_contribution, 'Approved January pension');
    } else fail('Approved YTD pension snapshot is incomplete.');
    const assessed = values.assessment_months;
    if (assessed === undefined && source.period.starts_on.slice(5, 7) === '01') latestMonths = 1;
    else if (Number.isInteger(assessed) && (assessed as number) > latestMonths && (assessed as number) <= Number(source.period.starts_on.slice(5, 7))) latestMonths = assessed as number;
    else fail('Approved YTD assessment months are invalid.');
    if (previousGross !== null && compareDecimalInputs(gross, previousGross) < 0) fail('Approved YTD gross decreases across periods.');
    if (previousWithheld !== null && compareDecimalInputs(withheld, previousWithheld) < 0) {
      const current = values.current_period_withholding;
      if (values.negative_tax_adjustment !== 'refund_in_current_period' || typeof current !== 'string' || !/^-[0-9]+(?:\.[0-9]+)?$/.test(current)) fail('Approved YTD PAYE decreases without a reconciled approved refund.');
      const priorValue = decimal(values.prior_paye_withheld, 'Prior approved PAYE');
      const policy = values.calculation_policy as DecimalCalculationPolicy;
      try { validateDecimalPolicy(policy); } catch { fail('Approved PAYE refund is missing its calculation policy.'); }
      if (compareDecimalInputs(priorValue, previousWithheld) !== 0 ||
          compareDecimalInputs(add(priorValue, current, policy), withheld) !== 0) fail('Approved YTD PAYE decreases without a reconciled approved refund.');
    }
    previousGross = latestGross = gross;
    previousWithheld = latestWithheld = withheld;
    latestReliefs = reliefs;
  }
  const last = prior[prior.length - 1];
  return {
    gross_emoluments: latestGross,
    paye_withheld: latestWithheld,
    pension_employee_contribution: latestPension,
    months_assessed: latestMonths,
    reliefs: latestReliefs!,
    source_period_id: last.period.id,
    opening_evidence_reference: `approved payroll ${last.period.id}`,
  };
}

export interface MonthlyStatutoryEmployeeInput {
  employment_category: string;
  tax_jurisdiction: string;
  pension_jurisdiction?: string;
  current_reliefs: PayeReliefClaims;
  relief_evidence_reference: string;
  opening_ytd?: MonthlyPayeYtd;
}

/** Validate and strip user-authored source data before storing a version for independent verification. */
export function validateMonthlyStatutoryInput(raw: unknown): MonthlyStatutoryEmployeeInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Employee statutory inputs must be an object.');
  const value = raw as Record<string, unknown>;
  const label = (key: string) => {
    const item = value[key];
    if (typeof item !== 'string' || item.trim().length < 2 || item.length > 160) fail(`${key} is required.`);
    return item.trim();
  };
  const claims = (source: unknown, name: string): PayeReliefClaims => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) fail(`${name} is required.`);
    const c = source as Record<string, unknown>;
    const result = Object.fromEntries(reliefKeys.map((key) => [key, decimal(c[key], `${name} ${key}`)])) as unknown as PayeReliefClaims;
    if (typeof c.other_claims_evidence_verified !== 'boolean' || typeof c.rent_claim_evidence_verified !== 'boolean') fail(`${name} evidence flags must be explicit booleans.`);
    result.other_claims_evidence_verified = c.other_claims_evidence_verified;
    result.rent_claim_evidence_verified = c.rent_claim_evidence_verified;
    return result;
  };
  const opening = value.opening_ytd;
  let opening_ytd: MonthlyPayeYtd | undefined;
  if (opening !== undefined && opening !== null) {
    if (typeof opening !== 'object' || Array.isArray(opening)) fail('Opening YTD must be an object.');
    const ytd = opening as Record<string, unknown>;
    if (typeof ytd.opening_evidence_reference !== 'string' || ytd.opening_evidence_reference.trim().length < 3 || ytd.opening_evidence_reference.length > 500 || ytd.source_period_id !== null) fail('Opening YTD needs evidence and cannot claim a prior payroll period.');
    if (!Number.isInteger(ytd.months_assessed) || (ytd.months_assessed as number) < 0 || (ytd.months_assessed as number) > 11) fail('Opening YTD months assessed must be an explicit number from 0 to 11.');
    opening_ytd = { gross_emoluments: decimal(ytd.gross_emoluments, 'Opening YTD gross'), reliefs: claims(ytd.reliefs, 'Opening YTD reliefs'), paye_withheld: decimal(ytd.paye_withheld, 'Opening YTD PAYE'),
      pension_employee_contribution: decimal(ytd.pension_employee_contribution, 'Opening YTD pension'), months_assessed: ytd.months_assessed as number,
      source_period_id: null, opening_evidence_reference: ytd.opening_evidence_reference.trim() };
  }
  const result = { employment_category: label('employment_category'), tax_jurisdiction: label('tax_jurisdiction'), pension_jurisdiction: label('pension_jurisdiction'), current_reliefs: claims(value.current_reliefs, 'Current reliefs'), relief_evidence_reference: label('relief_evidence_reference'), ...(opening_ytd ? { opening_ytd } : {}) };
  return result;
}

export interface MonthlyEmployeeStatutoryRules {
  paye: StatutoryRuleVersion<PayeRuleConfig> & {
    taxable_component_keys: string[];
    excluded_component_keys: string[];
  };
  pension: StatutoryRuleVersion<PensionRuleConfig>;
}

export interface MonthlyStatutoryCalculation {
  results: PayrollDraftResult[];
  totals: Record<string, string>;
  rule_versions: Array<{ id: string; version: number; category: string; jurisdiction: string }>;
  definition: { version: 'payroll-statutory-monthly-v1'; calculationOrder: string[] };
  snapshot_hash: string;
}

const reliefKeys = [
  'pension_employee_actual', 'nhf_actual', 'nhis_actual',
  'owner_occupied_mortgage_interest_actual', 'life_insurance_actual', 'annual_rent_paid',
] as const;

function fail(message: string): never {
  throw new Error(`PAYROLL_STATUTORY_BLOCKED: ${message}`);
}

function decimal(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length > 128 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) fail(`${name} is required as a nonnegative decimal string.`);
  return value;
}

function add(a: string, b: string, policy: DecimalCalculationPolicy): string {
  return evaluateAdvancedExpression(`(${a}) + (${b})`, () => undefined, policy);
}

function subtract(a: string, b: string, policy: DecimalCalculationPolicy): string {
  return evaluateAdvancedExpression(`(${a}) - (${b})`, () => undefined, policy);
}

function sum(values: string[], policy: DecimalCalculationPolicy): string {
  if (!values.length) return evaluateAdvancedExpression('0 + 0', () => undefined, policy);
  return evaluateAdvancedExpression(`SUM(${values.join(',')})`, () => undefined, policy);
}

function combineClaims(prior: PayeReliefClaims, current: PayeReliefClaims, policy: DecimalCalculationPolicy): PayeReliefClaims {
  const combined = Object.fromEntries(reliefKeys.map((key) => [key, add(decimal(prior[key], `Prior ${key}`), decimal(current[key], `Current ${key}`), policy)])) as unknown as PayeReliefClaims;
  const otherKeys = reliefKeys.filter((key) => key !== 'annual_rent_paid');
  const priorOther = otherKeys.some((key) => compareDecimalInputs(decimal(prior[key], `Prior ${key}`), '0') > 0);
  const currentOther = otherKeys.some((key) => compareDecimalInputs(decimal(current[key], `Current ${key}`), '0') > 0);
  const priorRent = compareDecimalInputs(decimal(prior.annual_rent_paid, 'Prior rent'), '0') > 0;
  const currentRent = compareDecimalInputs(decimal(current.annual_rent_paid, 'Current rent'), '0') > 0;
  combined.other_claims_evidence_verified = (!priorOther || prior.other_claims_evidence_verified) && (!currentOther || current.other_claims_evidence_verified);
  combined.rent_claim_evidence_verified = (!priorRent || prior.rent_claim_evidence_verified) && (!currentRent || current.rent_claim_evidence_verified);
  return combined;
}

function currentTaxableGross(
  profile: Record<string, unknown>,
  taxableKeys: string[],
  excludedKeys: string[],
  policy: DecimalCalculationPolicy,
): string {
  const components = [
    { key: 'basic_salary', amount: profile.basic_salary },
    ...((profile.allowances as Array<{ key: string; amount: string }>) ?? []),
  ];
  const taxable = new Set(taxableKeys);
  const excluded = new Set(excludedKeys);
  if (new Set(components.map((item) => item.key)).size !== components.length) fail('Earning component keys must be unique for statutory classification.');
  if (!taxable.size && !excluded.size) fail('PAYE rule must classify basic pay and every earning component as taxable or excluded.');
  for (const item of components) {
    if (taxable.has(item.key) === excluded.has(item.key)) fail(`PAYE rule must classify earning component "${item.key}" exactly once.`);
  }
  if ([...taxable, ...excluded].some((key) => !components.some((item) => item.key === key))) fail('PAYE rule references an earning component absent from this employee profile.');
  return sum(components.filter((item) => taxable.has(item.key)).map((item) => decimal(item.amount, `Taxable component ${item.key}`)), policy);
}

function validatePeriodRule(rule: { effective_from: string; effective_to: string | null; status: string; jurisdiction: string; category: string }, period: PayrollPeriodRow, category: string, jurisdiction: string) {
  if (rule.status !== 'approved' || rule.category !== category || rule.jurisdiction !== jurisdiction ||
      rule.effective_from > period.starts_on || (rule.effective_to !== null && rule.effective_to < period.ends_on)) {
    fail(`No approved ${category} rule covers the complete payroll period for jurisdiction ${jurisdiction}.`);
  }
}

/**
 * Authoritative employee-level monthly pipeline. YTD must come from the latest approved
 * payroll snapshot, or from an explicit sourced opening balance for the first in-platform run.
 * Annualized PAYE projects cumulative verified earnings and reliefs over assessed months,
 * then withholds only the nonnegative balance of tax due to date less prior PAYE.
 */
export function calculateMonthlyStatutoryPayroll(params: {
  period: PayrollPeriodRow;
  draftResults: PayrollDraftResult[];
  policies: Record<string, MonthlyStatutoryEmployeeInput>;
  rules: Record<string, MonthlyEmployeeStatutoryRules>;
  inputRecords?: Record<string, { id: string; version: number }>;
  calculationPolicy: DecimalCalculationPolicy;
  snapshotHash: (value: unknown) => string;
}): MonthlyStatutoryCalculation {
  const { period, draftResults, policies, rules, calculationPolicy } = params;
  if (period.frequency !== 'monthly' || !/^\d{4}-\d{2}-\d{2}$/.test(period.starts_on) || !/^\d{4}-\d{2}-\d{2}$/.test(period.ends_on)) fail('A valid monthly payroll period is required.');
  if (draftResults.length < 1 || draftResults.length > 200) fail('A statutory run requires 1–200 calculated employees.');
  const used: MonthlyStatutoryCalculation['rule_versions'] = [];
  const results: PayrollDraftResult[] = draftResults.map((draft) => {
    const policy = policies[draft.membership_id];
    const employeeRules = rules[draft.membership_id];
    if (!policy || !employeeRules) fail(`Statutory inputs and approved rules are required for employee ${draft.membership_id}.`);
    if (employeeRules.paye.organization_id !== period.organization_id || employeeRules.pension.organization_id !== period.organization_id) fail('A statutory rule belongs to another organization.');
    if (policy.employment_category.trim().length === 0 || policy.tax_jurisdiction.trim().length === 0 || policy.relief_evidence_reference.trim().length < 3) fail(`Employment category, tax jurisdiction and relief evidence reference are required for employee ${draft.membership_id}.`);
    const paye = employeeRules.paye;
    const pension = employeeRules.pension;
    validatePeriodRule(paye, period, 'paye', policy.tax_jurisdiction);
    validatePeriodRule(pension, period, 'pension', pension.jurisdiction);
    if (!['cumulative_annual_liability', 'annualized_current_period'].includes(paye.config.withholding_method)) fail('The approved PAYE rule uses a monthly withholding method this implementation does not support.');
    const snapshotInput = draft.input_snapshot as Record<string, unknown>;
    const profile = snapshotInput.profile as Record<string, unknown>;
    if (!profile || typeof profile !== 'object') fail('The stored employee compensation snapshot is incomplete.');
    const taxableCurrent = currentTaxableGross(profile, paye.taxable_component_keys, paye.excluded_component_keys, paye.rounding_policy);
    const ytd = policy.opening_ytd;
    if (!ytd || !ytd.opening_evidence_reference?.trim()) fail(`Verified year-to-date opening inputs are required for employee ${draft.membership_id}. Enter explicit values, including zeros.`);
    if (ytd.source_period_id === period.id) fail('The current payroll period cannot be its own year-to-date source.');
    if (!policy.current_reliefs || reliefKeys.some((key) => policy.current_reliefs[key] === undefined || policy.current_reliefs[key] === null)) fail('Every current-period relief input must be supplied explicitly, including zero amounts.');
    const cumulativeGross = add(decimal(ytd.gross_emoluments, 'Prior YTD gross'), taxableCurrent, paye.rounding_policy);
    const cumulativeReliefs = combineClaims(ytd.reliefs, policy.current_reliefs, paye.rounding_policy);
    const otherReliefKeys = reliefKeys.filter((key) => key !== 'annual_rent_paid');
    if (otherReliefKeys.some((key) => compareDecimalInputs(decimal(policy.current_reliefs[key], `Current ${key}`), '0') > 0) && policy.current_reliefs.other_claims_evidence_verified !== true) fail('Current-period relief claims require documented verification.');
    if (compareDecimalInputs(policy.current_reliefs.annual_rent_paid, '0') > 0 && policy.current_reliefs.rent_claim_evidence_verified !== true) fail('Current-period rent claims require documented verification.');
    const annualized = paye.config.withholding_method === 'annualized_current_period';
    const calendarMonth = Number(period.starts_on.slice(5, 7));
    const monthsAssessed = ytd.months_assessed + 1;
    if (monthsAssessed < 1 || monthsAssessed > calendarMonth || (calendarMonth === 1 && ytd.months_assessed !== 0)) fail('YTD assessment months do not match this payroll period.');
    if (ytd.months_assessed === 0 && (compareDecimalInputs(ytd.gross_emoluments, '0') !== 0 || compareDecimalInputs(ytd.paye_withheld, '0') !== 0 ||
      compareDecimalInputs(ytd.pension_employee_contribution, '0') !== 0 || reliefKeys.some(key => compareDecimalInputs(ytd.reliefs[key], '0') !== 0))) {
      fail('A zero-month opening YTD must contain explicit zero balances; otherwise provide verified prior months.');
    }
    const project = (value: string) => evaluateAdvancedExpression(`(${value}) * 12 / ${monthsAssessed}`, () => undefined, paye.rounding_policy);
    const annualGross = annualized ? project(cumulativeGross) : cumulativeGross;
    const annualReliefs = annualized ? { ...cumulativeReliefs, ...Object.fromEntries(reliefKeys.map(key => [key, project(cumulativeReliefs[key])])) } : cumulativeReliefs;
    const annual = calculateAnnualPaye(paye, {
      assessment_year: Number(period.starts_on.slice(0, 4)), effective_date: period.starts_on,
      annual_gross_emoluments: annualGross, reliefs: annualReliefs,
    });
    const chargeableToDate = annualized ? evaluateAdvancedExpression(`(${annual.chargeable_income}) * ${monthsAssessed} / 12`, () => undefined, paye.rounding_policy) : annual.chargeable_income;
    const priorPaye = decimal(ytd.paye_withheld, 'Prior PAYE withheld');
    const taxDueToDate = annualized ? evaluateAdvancedExpression(`(${annual.annual_paye}) * ${monthsAssessed} / 12`, () => undefined, paye.rounding_policy) : annual.annual_paye;
    const balance = subtract(taxDueToDate, priorPaye, paye.rounding_policy);
    const currentPaye = annualized && compareDecimalInputs(balance, '0') < 0 ? evaluateAdvancedExpression('0 + 0', () => undefined, paye.rounding_policy) : balance;
    if (!annualized && compareDecimalInputs(currentPaye, '0') < 0 && paye.config.negative_tax_adjustment !== 'refund_in_current_period') {
      fail('Cumulative PAYE is below tax already withheld. An approved refund/credit treatment is required.');
    }
    const pensionResult = calculatePension(pension, {
      effective_date: period.starts_on,
      employment_category: policy.employment_category,
      components: [
        { key: 'basic_salary', monthly_amount: decimal(profile.basic_salary, 'Basic salary') },
        ...(((profile.allowances as Array<{ key: string; amount: string }>) ?? []).map((c) => ({ key: c.key, monthly_amount: decimal(c.amount, `Pensionable component ${c.key}`) }))),
      ],
    });
    const cumulativePension = add(decimal(ytd.pension_employee_contribution, 'Prior YTD pension'), pensionResult.employee_contribution, calculationPolicy);
    const cumulativePaye = add(priorPaye, currentPaye, paye.rounding_policy);
    const base = draft.breakdown;
    const otherEmployee = '0';
    const otherEmployer = '0';
    const totalEmployeeDeductions = sum([base.deductions, pensionResult.employee_contribution, currentPaye, otherEmployee], calculationPolicy);
    const netPay = subtract(decimal(base.gross, 'Gross pay'), totalEmployeeDeductions, calculationPolicy);
    if (compareDecimalInputs(netPay, '0') < 0) fail('Employee deductions exceed gross pay.');
    const employerCost = sum([base.employer_cost, pensionResult.employer_contribution, otherEmployer], calculationPolicy);
    const statutory = {
      status: 'calculated',
      paye: {
        tax_year: period.starts_on.slice(0, 4),
        taxable_gross_current: taxableCurrent,
        cumulative_taxable_earnings: cumulativeGross,
        cumulative_gross_emoluments: cumulativeGross,
        cumulative_relief_claims: cumulativeReliefs,
        chargeable_income_to_date: chargeableToDate,
        annualized_chargeable_income: annual.chargeable_income,
        cumulative_tax: taxDueToDate,
        annualized_tax: annual.annual_paye,
        annualized_gross: annualGross,
        assessment_months: monthsAssessed,
        prior_paye_withheld: priorPaye,
        current_period_withholding: currentPaye,
        negative_tax_adjustment: paye.config.negative_tax_adjustment ?? null,
        cumulative_paye_withheld: cumulativePaye,
        source_period_id: ytd.source_period_id,
        opening_evidence_reference: ytd.opening_evidence_reference,
        current_relief_evidence_reference: policy.relief_evidence_reference,
        rule_id: paye.id, rule_version: paye.version,
        source_references: paye.source_references,
        calculation_policy: paye.rounding_policy,
      },
      pension: { ...pensionResult, cumulative_employee_contribution: cumulativePension },
      other_employee_contributions: [] as unknown[],
      other_employer_contributions: [] as unknown[],
      total_employee_deductions: totalEmployeeDeductions,
      net_pay: netPay,
      employer_cost: employerCost,
      warnings: [] as string[],
    };
    const snapshot = {
      ...snapshotInput,
      statutory_inputs: { policy, ytd, input_record_id: params.inputRecords?.[draft.membership_id]?.id ?? null, input_record_version: params.inputRecords?.[draft.membership_id]?.version ?? null },
      statutory,
    };
    used.push(
      { id: paye.id, version: paye.version, category: paye.category, jurisdiction: paye.jurisdiction },
      { id: pension.id, version: pension.version, category: pension.category, jurisdiction: pension.jurisdiction },
    );
    return {
      ...draft,
      input_snapshot: snapshot as unknown as Json,
      breakdown: {
        ...base,
        paye: currentPaye,
        employee_pension: pensionResult.employee_contribution,
        employer_pension: pensionResult.employer_contribution,
        statutory_deductions: totalEmployeeDeductions,
        net_pay: netPay,
        employer_cost: employerCost,
        taxable_gross_current: taxableCurrent,
        cumulative_taxable_earnings: cumulativeGross,
        cumulative_pension_employee: cumulativePension,
        cumulative_paye_withheld: cumulativePaye,
        taxable_income_to_date: chargeableToDate,
      },
    };
  });
  const totalKeys = [
    'gross', 'draft_net', 'draft_taxable', 'taxable_gross_current', 'paye', 'employee_pension', 'employer_pension', 'statutory_deductions', 'net_pay', 'employer_cost',
  ] as const;
  const totals = Object.fromEntries(totalKeys.map((key) => [key, sum(results.map((row) => row.breakdown[key]), calculationPolicy)]));
  const ruleVersions = [...new Map(used.map((r) => [`${r.category}:${r.jurisdiction}:${r.id}`, r])).values()];
  const definition = { version: 'payroll-statutory-monthly-v1' as const, calculationOrder: ['gross_pay', 'taxable_emoluments', 'cumulative_paye', 'pension', 'other_contributions', 'net_pay', 'employer_cost'] };
  const snapshot_hash = params.snapshotHash({ period: { id: period.id, revision: period.revision, starts_on: period.starts_on, ends_on: period.ends_on }, ruleVersions, results, totals, definition });
  return { results, totals, rule_versions: ruleVersions, definition, snapshot_hash };
}
