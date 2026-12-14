import { createHash } from 'node:crypto';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import { validateDecimalPolicy } from '@field/form-engine';
import type { Json, PayrollPeriodRow, PermissionKey, PayrollStatutoryRuleRow } from '@field/types';
import type { MembershipRepository } from '../repositories/membership-repository';
import type { OrganizationRepository } from '../repositories/organization-repository';
import { hasPermission } from '../permissions/permissions';
import type { PayrollOverview, PayrollRepository, StatutoryRuleDraft } from '../payroll/contracts';
import { calculatePayrollDraft, monthlyPeriod, payrollError, validateCompensation } from '../payroll/calculation';
import { calculateMonthlyStatutoryPayroll, resolveApprovedPayeYtd, validateMonthlyStatutoryInput, type MonthlyEmployeeStatutoryRules } from '../payroll/monthly-statutory';
import type { PayeRuleConfig, PensionRuleConfig, StatutoryRuleVersion } from '../payroll/statutory-calculations';

export class PayrollService {
  constructor(
    private readonly repository: PayrollRepository,
    private readonly memberships: MembershipRepository,
    private readonly organizations: Pick<OrganizationRepository, 'getById'>,
  ) {}
  private async authorize(actorId: string, organizationId: string, permission: PermissionKey = 'payroll.manage') {
    if (!actorId || !organizationId) return payrollError('PAYROLL_FORBIDDEN', 'An authenticated organization context is required.');
    const membership = await this.memberships.findUserMembershipInOrg(actorId, organizationId);
    if (!membership || membership.status !== 'active' || membership.organization_id !== organizationId || !hasPermission(membership.role_key, permission)) return payrollError('PAYROLL_FORBIDDEN', 'Payroll access requires an active payroll administrator in this organization.');
    const organization = await this.organizations.getById(organizationId);
    if (!organization || organization.status !== 'active' || organization.id !== organizationId) return payrollError('PAYROLL_FORBIDDEN', 'The organization is unavailable.');
    return organization;
  }
  async assertManage(actorId: string, organizationId: string): Promise<void> {
    await this.authorize(actorId, organizationId);
  }
  async overview(actorId: string, organizationId: string): Promise<PayrollOverview> {
    await this.authorize(actorId, organizationId, 'payroll.read');
    const [members, compensation, periods] = await Promise.all([
      this.memberships.getRoster(organizationId), this.repository.listCompensation(organizationId), this.repository.listPeriods(organizationId),
    ]);
    if (members.some(m => m.organization_id !== organizationId) || compensation.some(p => p.organization_id !== organizationId) || periods.some(p => p.organization_id !== organizationId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid tenant-scoped repository response.');
    return { members, compensation, periods };
  }
  async statutoryRules(actorId: string, organizationId: string): Promise<PayrollStatutoryRuleRow[]> {
    await this.authorize(actorId, organizationId, 'payroll.read');
    if (!this.repository.listStatutoryRules) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Statutory rule storage is not installed.');
    const rows = await this.repository.listStatutoryRules(organizationId);
    if (rows.some((r) => r.organization_id !== organizationId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid statutory rule tenant scope.');
    return rows;
  }
  async saveStatutoryRule(actorId: string, organizationId: string, raw: unknown): Promise<PayrollStatutoryRuleRow> {
    await this.authorize(actorId, organizationId);
    if (!this.repository.saveStatutoryRule) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Statutory rule storage is not installed.');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return payrollError('PAYROLL_INVALID', 'Provide a statutory rule object.');
    const r = raw as Record<string, unknown>;
    const date = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`));
    if (typeof r.rule_key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(r.rule_key) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 160 ||
        typeof r.jurisdiction !== 'string' || r.jurisdiction.trim().length < 2 || r.jurisdiction.length > 80 ||
        !['paye','pension','employee_deduction','employer_contribution'].includes(String(r.category)) || !date(r.effective_from) ||
        (r.effective_to !== null && r.effective_to !== undefined && (!date(r.effective_to) || String(r.effective_to) < String(r.effective_from))) ||
        !r.eligibility || typeof r.eligibility !== 'object' || Array.isArray(r.eligibility) || !r.config || typeof r.config !== 'object' || Array.isArray(r.config) ||
        !Number.isInteger(r.calculation_order) || (r.calculation_order as number) < 0 || (r.calculation_order as number) > 10000 ||
        !Array.isArray(r.taxable_components) || !r.taxable_components.every((v) => typeof v === 'string') ||
        !Array.isArray(r.pensionable_components) || !r.pensionable_components.every((v) => typeof v === 'string') ||
        !Array.isArray(r.excluded_components) || !r.excluded_components.every((v) => typeof v === 'string') ||
        !Array.isArray(r.source_references) || r.source_references.length < 1 || r.source_references.length > 32 ||
        r.source_references.some((source) => !source || typeof source !== 'object' || typeof (source as any).title !== 'string' || typeof (source as any).provision !== 'string' || typeof (source as any).url !== 'string' || !/^https:\/\//.test((source as any).url))) {
      return payrollError('PAYROLL_INVALID', 'Rule requires a valid key, jurisdiction, effective dates, explicit eligibility/configuration, component classifications and HTTPS source references.');
    }
    try { validateDecimalPolicy(r.rounding_policy as DecimalCalculationPolicy); } catch { return payrollError('PAYROLL_INVALID', 'Statutory rules require an explicit decimal rounding policy.'); }
    return this.repository.saveStatutoryRule(organizationId, actorId, r as unknown as StatutoryRuleDraft);
  }
  async saveProfile(actorId: string, organizationId: string, raw: unknown) {
    await this.authorize(actorId, organizationId);
    const profile = validateCompensation(raw);
    const members = await this.memberships.getRoster(organizationId);
    if (!members.some(m => m.organization_id === organizationId && m.membership_id === profile.membership_id && (m.status === 'active' || (m.status === 'disabled' && !profile.eligible && profile.employment_status === 'terminated')))) return payrollError('PAYROLL_INVALID', 'Choose an existing active member, or explicitly terminate an excluded disabled member profile.');
    return this.repository.saveCompensation(organizationId, actorId, profile);
  }
  async createPeriod(actorId: string, organizationId: string, month: unknown, rawPolicy: unknown) {
    await this.authorize(actorId, organizationId);
    const dates = monthlyPeriod(month);
    return this.repository.createPeriod(organizationId, actorId, dates.start, dates.end, this.policy(rawPolicy));
  }
  private policy(rawPolicy: unknown): DecimalCalculationPolicy | null {
    let policy: DecimalCalculationPolicy | null = null;
    if (rawPolicy !== null && rawPolicy !== undefined) {
      try { validateDecimalPolicy(rawPolicy as DecimalCalculationPolicy); } catch { return payrollError('PAYROLL_INVALID', 'Supply a complete explicit decimal policy or leave the draft unconfigured.'); }
      const p = rawPolicy as DecimalCalculationPolicy;
      policy = { id: p.id, scale: p.scale, significantDigits: p.significantDigits, rounding: p.rounding, roundingStage: p.roundingStage };
    }
    return policy;
  }
  async configurePeriod(actorId: string, organizationId: string, periodId: string, revision: unknown, rawPolicy: unknown) {
    await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (period.status !== 'draft' && period.status !== 'calculated') return payrollError('PAYROLL_IMMUTABLE', 'Reviewed/finalized periods cannot be reconfigured.');
    if (!Number.isInteger(revision) || revision !== period.revision) return payrollError('PAYROLL_CONFLICT', 'Reload the changed period.');
    return this.repository.configurePeriod(organizationId, actorId, period, this.policy(rawPolicy));
  }
  private async period(organizationId: string, periodId: string): Promise<PayrollPeriodRow> {
    const period = await this.repository.getPeriod(organizationId, periodId);
    if (!period || period.organization_id !== organizationId) return payrollError('PAYROLL_NOT_FOUND', 'Payroll period not found.');
    return period;
  }
  async details(actorId: string, organizationId: string, periodId: string) {
    await this.authorize(actorId, organizationId, 'payroll.read');
    const period = await this.period(organizationId, periodId);
    const results = await this.repository.listResults(organizationId, periodId);
    if (results.some(r => r.organization_id !== organizationId || r.period_id !== periodId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid result scope.');
    const paymentAuthorization = this.repository.paymentAuthorization
      ? await this.repository.paymentAuthorization(organizationId, periodId) : null;
    if (paymentAuthorization && (paymentAuthorization.organization_id !== organizationId || paymentAuthorization.period_id !== periodId))
      return payrollError('PAYROLL_FORBIDDEN', 'Invalid payment authorization scope.');
    return { period, results, paymentAuthorization };
  }
  private async finalizationRequest(actorId: string, organizationId: string, periodId: string,
    expectedRevision: unknown, confirmedNetPay: unknown) {
    await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (period.status !== 'approved' || period.statutory_status !== 'calculated')
      return payrollError('PAYROLL_NOT_READY', 'A separately approved statutory payroll period is required.');
    if (!Number.isInteger(expectedRevision) || period.revision !== expectedRevision)
      return payrollError('PAYROLL_CONFLICT', 'The approved payroll period changed; reload it.');
    const net = period.totals && typeof period.totals === 'object' && !Array.isArray(period.totals)
      ? (period.totals as Record<string, unknown>).net_pay : undefined;
    if (typeof net !== 'string' || !/^\d+(?:\.\d+)?$/.test(net) || confirmedNetPay !== net)
      return payrollError('PAYROLL_CONFLICT', 'Confirm the exact current net pay amount.');
    return { period, net };
  }
  async authorizePayment(actorId: string, organizationId: string, periodId: string,
    expectedRevision: unknown, confirmedNetPay: unknown) {
    const { period, net } = await this.finalizationRequest(actorId, organizationId, periodId, expectedRevision, confirmedNetPay);
    if (!this.repository.authorizePayment) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Payment safeguard storage is not installed.');
    return this.repository.authorizePayment(organizationId, actorId, period, net);
  }
  async finalize(actorId: string, organizationId: string, periodId: string,
    expectedRevision: unknown, confirmedNetPay: unknown) {
    const { period, net } = await this.finalizationRequest(actorId, organizationId, periodId, expectedRevision, confirmedNetPay);
    if (!this.repository.finalizePeriod) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Finalization storage is not installed.');
    return this.repository.finalizePeriod(organizationId, actorId, period, net);
  }
  async calculate(actorId: string, organizationId: string, periodId: string, expectedRevision: unknown) {
    const organization = await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (!Number.isInteger(expectedRevision) || period.revision !== expectedRevision) return payrollError('PAYROLL_CONFLICT', 'The payroll period changed; reload before calculating.');
    const [profiles, members] = await Promise.all([this.repository.listCompensation(organizationId), this.memberships.getRoster(organizationId)]);
    const calculation = calculatePayrollDraft(period, profiles, members, organization.name);
    return this.repository.commitCalculation(organizationId, actorId, period, profiles.map(p => p.id).sort(), calculation);
  }
  async statutoryInputs(actorId: string, organizationId: string, periodId: string) {
    await this.authorize(actorId, organizationId, 'payroll.read');
    await this.period(organizationId, periodId);
    if (!this.repository.listStatutoryInputs) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Statutory input storage is not installed.');
    const rows = await this.repository.listStatutoryInputs(organizationId, periodId);
    if (rows.some(row => row.organization_id !== organizationId || row.period_id !== periodId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid statutory input tenant scope.');
    return rows;
  }
  async saveStatutoryInput(actorId: string, organizationId: string, periodId: string, membershipId: string, raw: unknown) {
    await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (period.status !== 'calculated' || period.statutory_status !== 'not_assessed') return payrollError('PAYROLL_NOT_READY', 'Calculate an unassessed draft period before entering statutory inputs.');
    const results = await this.repository.listResults(organizationId, periodId);
    if (!results.some(row => row.organization_id === organizationId && row.period_id === periodId && row.membership_id === membershipId)) return payrollError('PAYROLL_INVALID', 'Employee is not in this payroll period.');
    if (!this.repository.saveStatutoryInput) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Statutory input storage is not installed.');
    return this.repository.saveStatutoryInput(organizationId, actorId, periodId, membershipId, validateMonthlyStatutoryInput(raw) as unknown as Json);
  }
  async verifyStatutoryInput(actorId: string, organizationId: string, periodId: string, inputId: string) {
    await this.authorize(actorId, organizationId);
    const rows = await this.statutoryInputs(actorId, organizationId, periodId);
    if (!rows.some(row => row.id === inputId)) return payrollError('PAYROLL_NOT_FOUND', 'Statutory input version not found.');
    if (!this.repository.verifyStatutoryInput) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Statutory input verification is not installed.');
    return this.repository.verifyStatutoryInput(organizationId, actorId, inputId);
  }
  async assessStatutory(actorId: string, organizationId: string, periodId: string, expectedRevision: unknown) {
    const organization = await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (period.status !== 'calculated' || period.statutory_status !== 'not_assessed') return payrollError('PAYROLL_NOT_READY', 'An unassessed calculated draft is required. Recalculate the draft to replace a prior assessment.');
    if (!Number.isInteger(expectedRevision) || expectedRevision !== period.revision) return payrollError('PAYROLL_CONFLICT', 'Payroll period changed; reload before assessment.');
    if (!this.repository.listStatutoryInputs || !this.repository.listApprovedYtdSources || !this.repository.listStatutoryRules || !this.repository.commitStatutoryCalculation) return payrollError('PAYROLL_STORAGE_UNAVAILABLE', 'Monthly statutory storage is not installed.');
    const [profiles, members, inputRows, rules, ytdSources] = await Promise.all([
      this.repository.listCompensation(organizationId), this.memberships.getRoster(organizationId), this.repository.listStatutoryInputs(organizationId, periodId),
      this.repository.listStatutoryRules(organizationId), this.repository.listApprovedYtdSources(organizationId, period.starts_on.slice(0, 4)),
    ]);
    if (inputRows.some(row => row.organization_id !== organizationId || row.period_id !== periodId) || rules.some(row => row.organization_id !== organizationId) || profiles.some(row => row.organization_id !== organizationId) || members.some(row => row.organization_id !== organizationId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid tenant-scoped statutory sources.');
    if (ytdSources.some(source => source.period.organization_id !== organizationId || source.result.organization_id !== organizationId)) return payrollError('PAYROLL_FORBIDDEN', 'Invalid YTD tenant scope.');
    if (ytdSources.some(source => source.period.starts_on > period.starts_on)) return payrollError('PAYROLL_CONFLICT', 'Later approved payroll blocks historical statutory assessment.');
    if (rules.some(rule => ['employee_deduction', 'employer_contribution'].includes(rule.category) && rule.approval_status === 'approved' && rule.effective_from <= period.starts_on && (!rule.effective_to || rule.effective_to >= period.ends_on))) {
      return payrollError('PAYROLL_STATUTORY_BLOCKED', 'An approved additional statutory component applies to this period, but its monthly calculator is not configured.');
    }
    const draftPeriod = { ...period, revision: period.revision - 1 };
    const draft = calculatePayrollDraft(draftPeriod, profiles, members, organization.name);
    if (draft.snapshot_hash !== period.snapshot_hash) return payrollError('PAYROLL_CONFLICT', 'Draft sources changed since calculation; recalculate the draft.');
    const latestInputs = new Map<string, typeof inputRows[number]>();
    for (const row of inputRows) {
      const previous = latestInputs.get(row.membership_id);
      if (!previous || row.version > previous.version) latestInputs.set(row.membership_id, row);
    }
    const employeePolicies: Record<string, ReturnType<typeof validateMonthlyStatutoryInput>> = {};
    const employeeRules: Record<string, MonthlyEmployeeStatutoryRules> = {};
    const inputRecords: Record<string, { id: string; version: number }> = {};
    const chosenInputs: string[] = [];
    const choose = <T,>(category: 'paye' | 'pension', jurisdiction: string): StatutoryRuleVersion<T> & { taxable_component_keys: string[]; excluded_component_keys: string[] } => {
      const matches = rules.filter(rule => rule.category === category && rule.jurisdiction === jurisdiction && rule.approval_status === 'approved' && rule.effective_from <= period.starts_on && (!rule.effective_to || rule.effective_to >= period.ends_on));
      if (matches.length !== 1) return payrollError('PAYROLL_STATUTORY_BLOCKED', `Exactly one approved ${category} rule must cover this period in ${jurisdiction}.`);
      const row = matches[0];
      return { id: row.id, organization_id: row.organization_id, version: row.version, name: row.name, jurisdiction: row.jurisdiction, category: row.category, effective_from: row.effective_from, effective_to: row.effective_to, status: row.approval_status, created_by: row.created_by, approved_by: row.approved_by, approval_instance_id: row.approval_instance_id, source_references: row.source_references as StatutoryRuleVersion['source_references'], rounding_policy: row.rounding_policy as unknown as DecimalCalculationPolicy, config: row.config as unknown as T, taxable_component_keys: row.taxable_components, excluded_component_keys: row.excluded_components };
    };
    for (const result of draft.results) {
      const row = latestInputs.get(result.membership_id);
      if (!row || row.status !== 'verified' || row.draft_snapshot_hash !== period.snapshot_hash || !row.verified_by || row.verified_by === row.created_by) return payrollError('PAYROLL_STATUTORY_BLOCKED', `A separately verified current statutory input is required for ${result.membership_id}.`);
      const input = validateMonthlyStatutoryInput(row.input);
      const sources = ytdSources.filter(source => source.result.membership_id === result.membership_id);
      const prior = resolveApprovedPayeYtd(organizationId, result.membership_id, period, sources);
      if (prior && input.opening_ytd) return payrollError('PAYROLL_STATUTORY_BLOCKED', 'An opening YTD balance cannot override approved in-platform payroll history.');
      if (!prior && !input.opening_ytd) return payrollError('PAYROLL_STATUTORY_BLOCKED', `An independently verified opening YTD balance is required for ${result.membership_id}.`);
      employeePolicies[result.membership_id] = { ...input, opening_ytd: prior ?? input.opening_ytd };
      inputRecords[result.membership_id] = { id: row.id, version: row.version };
      employeeRules[result.membership_id] = { paye: choose<PayeRuleConfig>('paye', input.tax_jurisdiction), pension: choose<PensionRuleConfig>('pension', input.pension_jurisdiction!) };
      chosenInputs.push(row.id);
    }
    const calculation = calculateMonthlyStatutoryPayroll({ period, draftResults: draft.results, policies: employeePolicies, rules: employeeRules, inputRecords, calculationPolicy: period.decimal_policy as unknown as DecimalCalculationPolicy, snapshotHash: value => createHash('sha256').update(JSON.stringify(value)).digest('hex') });
    return this.repository.commitStatutoryCalculation(organizationId, actorId, period, profiles.map(row => row.id).sort(), chosenInputs.sort(), calculation);
  }
  async transition(actorId: string, organizationId: string, periodId: string, _target: 'under_review' | 'approved' | 'finalized') {
    await this.authorize(actorId, organizationId);
    const period = await this.period(organizationId, periodId);
    if (period.status === 'finalized') return payrollError('PAYROLL_IMMUTABLE', 'Finalized payroll cannot be changed.');
    // Never substitute a payroll-specific approval engine or interpret draft net as statutory net.
    return payrollError('PAYROLL_REVIEW_BLOCKED', 'Statutory rule approval and an authorized existing workflow binding are required before review, approval or finalization. This foundation produces draft estimates only.');
  }
}
