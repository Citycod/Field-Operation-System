import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json, PayrollCompensationRow, PayrollPeriodRow, PayrollPaymentAuthorizationRow, PayrollStatutoryInputRow, PayrollStatutoryRuleRow } from '@field/types';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import type { CompensationInput, PayrollCalculation, PayrollRepository, StatutoryRuleDraft } from '../../payroll/contracts';
import type { ApprovedYtdSource, MonthlyStatutoryCalculation } from '../../payroll/monthly-statutory';

function fail(error: { code?: string; message: string } | null): void {
  if (!error) return;
  if (error.code === '23505') throw new Error('PAYROLL_DUPLICATE: An identical compensation version or monthly period already exists.');
  if (['22P02', '22007', '23514'].includes(error.code ?? '')) throw new Error('PAYROLL_INVALID: Invalid payroll identifier, date or data constraint.');
  const known = error.message.match(/PAYROLL_[A-Z_]+/);
  if (known) throw new Error(`${known[0]}: Payroll state changed or the operation is not permitted. Reload and review the inputs.`);
  throw new Error('PAYROLL_STORAGE_UNAVAILABLE: Payroll storage is unavailable. Confirm the foundation migration has been installed in the intended environment.');
}
const json = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;
export class SupabasePayrollRepository implements PayrollRepository {
  constructor(private readonly reader: SupabaseClient<Database>, private readonly writer: SupabaseClient<Database>) {}
  async listCompensation(organizationId: string) {
    // Explicit pagination avoids silently truncating compensation history at PostgREST's row cap.
    const rows: PayrollCompensationRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await this.reader.from('payroll_compensation_versions').select('*').eq('organization_id', organizationId).order('id').range(offset, offset + 499);
      fail(error); rows.push(...(data ?? []));
      if ((data?.length ?? 0) < 500) return rows;
      if (rows.length >= 10000) throw new Error('PAYROLL_LIMIT: Compensation history exceeds this foundation’s supported read budget.');
    }
  }
  async listPeriods(organizationId: string) {
    const { data, error } = await this.reader.from('payroll_periods').select('*').eq('organization_id', organizationId).order('starts_on', { ascending: false }).limit(120);
    fail(error); return data ?? [];
  }
  async getPeriod(organizationId: string, periodId: string) {
    const { data, error } = await this.reader.from('payroll_periods').select('*').eq('organization_id', organizationId).eq('id', periodId).maybeSingle();
    fail(error); return data;
  }
  async listResults(organizationId: string, periodId: string) {
    const { data, error } = await this.reader.from('payroll_results').select('*').eq('organization_id', organizationId).eq('period_id', periodId).order('membership_id').limit(201);
    fail(error); if ((data?.length ?? 0) > 200) throw new Error('PAYROLL_LIMIT: Result limit exceeded.'); return data ?? [];
  }
  async listStatutoryRules(organizationId: string) {
    const { data, error } = await this.reader.from('payroll_statutory_rule_versions').select('*').eq('organization_id', organizationId).order('rule_key').order('version', { ascending: false }).limit(500);
    fail(error); if ((data?.length ?? 0) >= 500) throw new Error('PAYROLL_LIMIT: Statutory rule list may be truncated; resolve rule history before assessment.');
    return (data ?? []) as unknown as PayrollStatutoryRuleRow[];
  }
  async listStatutoryInputs(organizationId: string, periodId: string) {
    const rows: PayrollStatutoryInputRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await this.reader.from('payroll_statutory_inputs').select('*').eq('organization_id', organizationId).eq('period_id', periodId).order('membership_id').order('version').range(offset, offset + 499);
      fail(error); rows.push(...(data ?? []));
      if ((data?.length ?? 0) < 500) return rows;
      if (rows.length >= 10000) throw new Error('PAYROLL_LIMIT: Too many statutory input versions.');
    }
  }
  async listApprovedYtdSources(organizationId: string, taxYear: string): Promise<ApprovedYtdSource[]> {
    const { data: periods, error } = await this.reader.from('payroll_periods').select('*').eq('organization_id', organizationId).gte('starts_on', `${taxYear}-01-01`).lte('starts_on', `${taxYear}-12-31`).in('status', ['approved', 'finalized']).order('starts_on').limit(13);
    fail(error); if ((periods?.length ?? 0) > 12) throw new Error('PAYROLL_LIMIT: Too many approved periods in one tax year.');
    const sources: ApprovedYtdSource[] = [];
    for (const period of periods ?? []) {
      const results = await this.listResults(organizationId, period.id);
      if (!results.length) throw new Error('PAYROLL_STATUTORY_BLOCKED: An approved payroll period has no employee results.');
      for (const result of results) sources.push({ period, result });
    }
    return sources;
  }
  private async phase3Write<T>(action: string, organizationId: string, actorId: string, payload: unknown): Promise<T> {
    const { data, error } = await this.writer.rpc('payroll_phase3_write', { p_action: action, p_organization_id: organizationId, p_actor_id: actorId, p_payload: json(payload) });
    fail(error); if (!data || typeof data !== 'object') throw new Error('PAYROLL_STORAGE_UNAVAILABLE: Missing Phase 3 write result.');
    return data as T;
  }
  saveStatutoryInput(organizationId: string, actorId: string, periodId: string, membershipId: string, input: Json) {
    return this.phase3Write<PayrollStatutoryInputRow>('save_input', organizationId, actorId, { period_id: periodId, membership_id: membershipId, input });
  }
  verifyStatutoryInput(organizationId: string, actorId: string, inputId: string) {
    return this.phase3Write<PayrollStatutoryInputRow>('verify_input', organizationId, actorId, { input_id: inputId });
  }
  commitStatutoryCalculation(organizationId: string, actorId: string, period: PayrollPeriodRow, sourceIds: string[], inputIds: string[], calculation: MonthlyStatutoryCalculation) {
    return this.phase3Write<PayrollPeriodRow>('commit_statutory', organizationId, actorId, { period_id: period.id, expected_revision: period.revision, expected_draft_hash: period.snapshot_hash, source_ids: sourceIds, input_ids: inputIds, calculation });
  }
  async paymentAuthorization(organizationId: string, periodId: string) {
    const { data, error } = await this.reader.from('payroll_payment_authorizations').select('*')
      .eq('organization_id', organizationId).eq('period_id', periodId).maybeSingle();
    fail(error);
    return data as PayrollPaymentAuthorizationRow | null;
  }
  private async finalizationWrite<T>(action: string, organizationId: string, actorId: string, period: PayrollPeriodRow, confirmedNetPay: string): Promise<T> {
    const { data, error } = await this.writer.rpc('payroll_finalize_write', {
      p_action: action, p_organization_id: organizationId, p_actor_id: actorId,
      p_payload: { period_id: period.id, expected_revision: period.revision,
        snapshot_hash: period.snapshot_hash, confirmed_net_pay: confirmedNetPay, confirmed: true },
    });
    fail(error);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('PAYROLL_STORAGE_UNAVAILABLE: Missing finalization response.');
    return data as T;
  }
  authorizePayment(organizationId: string, actorId: string, period: PayrollPeriodRow, confirmedNetPay: string) {
    return this.finalizationWrite<PayrollPaymentAuthorizationRow>('authorize_payment', organizationId, actorId, period, confirmedNetPay);
  }
  finalizePeriod(organizationId: string, actorId: string, period: PayrollPeriodRow, confirmedNetPay: string) {
    return this.finalizationWrite<PayrollPeriodRow>('finalize', organizationId, actorId, period, confirmedNetPay);
  }
  private async write<T>(action: string, organizationId: string, actorId: string, payload: unknown): Promise<T> {
    const { data, error } = await this.writer.rpc('payroll_foundation_write', { p_action: action, p_organization_id: organizationId, p_actor_id: actorId, p_payload: json(payload) });
    fail(error); if (!data || typeof data !== 'object') throw new Error('PAYROLL_STORAGE_UNAVAILABLE: Missing write result.');
    return data as T;
  }
  saveCompensation(organizationId: string, actorId: string, input: CompensationInput) { return this.write<PayrollCompensationRow>('save_compensation', organizationId, actorId, input); }
  async saveStatutoryRule(organizationId: string, actorId: string, input: StatutoryRuleDraft) {
    const { data, error } = await this.writer.rpc('payroll_phase2_write', { p_action: 'save_statutory_rule', p_organization_id: organizationId, p_actor_id: actorId, p_payload: json(input) });
    fail(error); if (!data || typeof data !== 'object') throw new Error('PAYROLL_STORAGE_UNAVAILABLE: Missing statutory rule result.');
    return data as unknown as PayrollStatutoryRuleRow;
  }
  createPeriod(organizationId: string, actorId: string, startsOn: string, endsOn: string, policy: DecimalCalculationPolicy | null) {
    return this.write<PayrollPeriodRow>('create_period', organizationId, actorId, { starts_on: startsOn, ends_on: endsOn, policy });
  }
  configurePeriod(organizationId: string, actorId: string, period: PayrollPeriodRow, policy: DecimalCalculationPolicy | null) {
    return this.write<PayrollPeriodRow>('configure_period', organizationId, actorId, { period_id: period.id, expected_revision: period.revision, policy });
  }
  commitCalculation(organizationId: string, actorId: string, period: PayrollPeriodRow, sourceIds: string[], calculation: PayrollCalculation) {
    return this.write<PayrollPeriodRow>('commit_calculation', organizationId, actorId, { period_id: period.id, expected_revision: period.revision, source_ids: sourceIds, calculation });
  }
}
