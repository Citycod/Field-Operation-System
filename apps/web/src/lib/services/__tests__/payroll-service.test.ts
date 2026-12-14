import { beforeEach, describe, expect, it } from 'vitest';
import type { DecimalCalculationPolicy } from '@field/form-engine';
import type { Json, PayrollCompensationRow, PayrollPeriodRow, PayrollResultRow, OrganizationMemberRosterItem, PlatformRole } from '@field/types';
import type { CompensationInput, PayrollCalculation, PayrollRepository } from '../../payroll/contracts';
import type { MembershipRepository } from '../../repositories/membership-repository';
import { calculatePayrollDraft, monthlyPeriod, validateCompensation } from '../../payroll/calculation';
import { PayrollService } from '../payroll-service';

const org = 'org-a', actor = 'actor-a';
const policy: DecimalCalculationPolicy = { id: 'synthetic-only', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' };
const clone = <T>(value: T): T => structuredClone(value);
function member(id = 'member-a'): OrganizationMemberRosterItem {
  return { membership_id: id, organization_id: org, user_id: `user-${id}`, role_key: 'employee', status: 'active', email: `${id}@synthetic.invalid`, first_name: 'Synthetic', last_name: id } as OrganizationMemberRosterItem;
}
function profile(overrides: Partial<CompensationInput> = {}): CompensationInput {
  return { membership_id: 'member-a', employee_reference: 'EMP-001', employment_status: 'employed', department: 'Operations', designation: 'Engineer', salary_structure: 'fixed-monthly-v1', frequency: 'monthly', effective_from: '2026-01-01', eligible: true, basic_salary: '0.10', allowances: [{ key: 'travel', label: 'Travel', amount: '0.20', tax_treatment: 'ordinary' }], deductions: [{ key: 'voluntary', label: 'Voluntary', amount: '0.05', tax_treatment: 'exclude_from_draft_taxable' }], employer_contributions: [{ key: 'benefit', label: 'Benefit', amount: '0.07', tax_treatment: 'ordinary' }], ...overrides };
}
class MemoryPayrollRepository implements PayrollRepository {
  profiles: PayrollCompensationRow[] = [];
  periods: PayrollPeriodRow[] = [];
  results: PayrollResultRow[] = [];
  beforeCommit?: () => void;
  async listCompensation(id: string) { return clone(this.profiles.filter(p => p.organization_id === id)); }
  async listPeriods(id: string) { return clone(this.periods.filter(p => p.organization_id === id)); }
  async getPeriod(id: string, periodId: string) { return clone(this.periods.find(p => p.organization_id === id && p.id === periodId) ?? null); }
  async listResults(id: string, periodId: string) { return clone(this.results.filter(r => r.organization_id === id && r.period_id === periodId)); }
  async saveCompensation(id: string, user: string, input: CompensationInput) {
    if (this.profiles.some(p => p.organization_id === id && p.membership_id === input.membership_id && JSON.stringify(validateCompensation(p)) === JSON.stringify(input))) throw new Error('PAYROLL_DUPLICATE');
    const version = this.profiles.filter(p => p.organization_id === id && p.membership_id === input.membership_id).length + 1;
    const row: PayrollCompensationRow = { ...input, version, allowances: clone(input.allowances) as unknown as Json, deductions: clone(input.deductions) as unknown as Json, employer_contributions: clone(input.employer_contributions) as unknown as Json, id: `comp-${this.profiles.length}`, organization_id: id, created_by: user, created_at: '2026-01-01T00:00:00Z' };
    this.profiles.push(clone(row));
    for (const period of this.periods) if (period.organization_id === id && period.status === 'calculated' && period.ends_on >= input.effective_from) {
      this.results = this.results.filter(r => r.organization_id !== id || r.period_id !== period.id);
      Object.assign(period, { status: 'draft', revision: period.revision + 1, calculation_definition: null, totals: null, snapshot_hash: null, calculated_at: null, calculated_by: null });
    }
    return clone(row);
  }
  async createPeriod(id: string, user: string, start: string, end: string, p: DecimalCalculationPolicy | null) {
    if (this.periods.some(period => period.organization_id === id && period.starts_on === start)) throw new Error('PAYROLL_DUPLICATE');
    const row: PayrollPeriodRow = { id: `period-${this.periods.length}`, organization_id: id, starts_on: start, ends_on: end, frequency: 'monthly', currency: 'NGN', status: 'draft', revision: 0, decimal_policy: clone(p) as unknown as Json, calculation_definition: null, totals: null, snapshot_hash: null, statutory_status: 'not_assessed', statutory_rule_versions: [], approval_instance_id: null, created_by: user, calculated_by: null, created_at: '2026-01-01T00:00:00Z', calculated_at: null, finalized_by: null, finalized_at: null };
    this.periods.push(row); return clone(row);
  }
  current(id: string, source: PayrollPeriodRow) {
    const row = this.periods.find(p => p.organization_id === id && p.id === source.id)!;
    if (!row || row.revision !== source.revision) throw new Error('PAYROLL_CONFLICT');
    if (!['draft', 'calculated'].includes(row.status)) throw new Error('PAYROLL_IMMUTABLE');
    return row;
  }
  async configurePeriod(id: string, user: string, source: PayrollPeriodRow, p: DecimalCalculationPolicy | null) {
    const row = this.current(id, source);
    this.results = this.results.filter(r => r.period_id !== row.id || r.organization_id !== id);
    Object.assign(row, { status: 'draft', revision: row.revision + 1, decimal_policy: clone(p), calculation_definition: null, totals: null, snapshot_hash: null, calculated_by: null, calculated_at: null });
    return clone(row);
  }
  async commitCalculation(id: string, user: string, source: PayrollPeriodRow, ids: string[], calculation: PayrollCalculation) {
    this.beforeCommit?.();
    const row = this.current(id, source);
    if (JSON.stringify(this.profiles.filter(p => p.organization_id === id).map(p => p.id).sort()) !== JSON.stringify(ids)) throw new Error('PAYROLL_CONFLICT');
    const results = calculation.results.map((r, i) => ({ ...clone(r), id: `${row.id}-${i}`, organization_id: id, period_id: row.id, created_at: '2026-01-01T00:00:00Z' } as unknown as PayrollResultRow));
    this.results = [...this.results.filter(r => r.period_id !== row.id || r.organization_id !== id), ...results];
    Object.assign(row, { status: 'calculated', revision: row.revision + 1, totals: clone(calculation.totals), calculation_definition: clone(calculation.definition), snapshot_hash: calculation.snapshot_hash, calculated_by: user, calculated_at: '2026-01-01T00:00:00Z' });
    return clone(row);
  }
}
describe('payroll foundation', () => {
  let repo: MemoryPayrollRepository, service: PayrollService;
  let role: PlatformRole, roster: OrganizationMemberRosterItem[], active: boolean;
  beforeEach(() => {
    repo = new MemoryPayrollRepository(); role = 'business_admin'; roster = [member()]; active = true;
    const memberships = {
      findUserMembershipInOrg: async (user: string, id: string) => user === actor && id === org && active ? { id: 'admin', organization_id: org, user_id: actor, status: 'active', role_key: role } : null,
      getRoster: async () => clone(roster),
    } as unknown as MembershipRepository;
    service = new PayrollService(repo, memberships, { getById: async id => id === org && active ? { id: org, name: 'Synthetic employer', slug: 'synthetic', status: 'active', created_at: '', updated_at: '' } : null });
  });
  async function ready(month = '2026-01') { await service.saveProfile(actor, org, profile()); return service.createPeriod(actor, org, month, policy); }

  it('saves compensation against an existing member and prevents identical duplicate versions', async () => {
    const row = await service.saveProfile(actor, org, profile());
    expect(row.membership_id).toBe('member-a'); expect(row.basic_salary).toBe('0.10');
    await expect(service.saveProfile(actor, org, profile())).rejects.toThrow('PAYROLL_DUPLICATE');
    await expect(service.saveProfile(actor, org, profile({ membership_id: 'foreign-member' }))).rejects.toThrow('PAYROLL_INVALID');
  });
  it.each([1, true, null, '1e5', '0x10', '-1', 'NaN', 'Infinity', ''])('rejects invalid financial input %j', value => {
    expect(() => validateCompensation({ ...profile(), basic_salary: value })).toThrow('PAYROLL_INVALID');
  });
  it('validates dates, employment/eligibility and component identity/treatment', () => {
    expect(() => validateCompensation(profile({ effective_from: '2026-02-30' }))).toThrow();
    expect(() => validateCompensation(profile({ effective_from: '0000-01-01' }))).toThrow();
    expect(() => validateCompensation(profile({ employment_status: 'terminated', eligible: true }))).toThrow();
    expect(() => validateCompensation({ ...profile(), allowances: [profile().allowances[0], profile().allowances[0]] })).toThrow();
    expect(() => validateCompensation({ ...profile(), deductions: [{ key: 'x', label: 'X', amount: '1' }] })).toThrow();
  });
  it('creates monthly periods with calendar boundaries and duplicate prevention', async () => {
    expect(monthlyPeriod('2024-02')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
    expect(monthlyPeriod('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(() => monthlyPeriod('2026-13')).toThrow();
    const period = await service.createPeriod(actor, org, '2026-01', null);
    expect(period.status).toBe('draft');
    await expect(service.createPeriod(actor, org, '2026-01', policy)).rejects.toThrow('PAYROLL_DUPLICATE');
  });
  it('calculates exact salary, allowances, deductions, employer contributions and totals', async () => {
    const period = await ready(); const result = await service.calculate(actor, org, period.id, 0);
    expect(result.totals).toEqual({ basic: '0.10', allowances: '0.20', gross: '0.30', deductions: '0.05', employer_contributions: '0.07', draft_taxable: '0.25', draft_net: '0.25', employer_cost: '0.37' });
    expect(result.snapshot_hash).toMatch(/^[a-f0-9]{64}$/); expect(result.statutory_status).toBe('not_assessed');
    expect(repo.results[0].input_snapshot).toMatchObject({ compensation_id: repo.profiles[0].id, employee: { user_id: 'user-member-a' }, employer: { organization_id: org }, payment_status: 'not_recorded' });
    expect(result.calculation_definition).toHaveProperty('version', 'payroll-draft-v1');
  });
  it('requires explicit decimal policy and invalidates stale results on policy configuration', async () => {
    await service.saveProfile(actor, org, profile());
    const period = await service.createPeriod(actor, org, '2026-01', null);
    await expect(service.calculate(actor, org, period.id, 0)).rejects.toThrow('PAYROLL_POLICY_REQUIRED');
    const configured = await service.configurePeriod(actor, org, period.id, 0, policy);
    await service.calculate(actor, org, period.id, configured.revision);
    const updated = await service.configurePeriod(actor, org, period.id, 2, { ...policy, rounding: 'half-up' });
    expect(updated.status).toBe('draft'); expect(updated.totals).toBeNull(); expect(repo.results).toHaveLength(0);
    await expect(service.configurePeriod(actor, org, period.id, 0, policy)).rejects.toThrow('PAYROLL_CONFLICT');
  });
  it('uses explicit rounding without changing monetary inputs to Number', async () => {
    await service.saveProfile(actor, org, profile({ basic_salary: '1.005', allowances: [], deductions: [], employer_contributions: [] }));
    const first = await service.createPeriod(actor, org, '2026-01', policy);
    expect((await service.calculate(actor, org, first.id, 0)).totals).toHaveProperty('basic', '1.00');
    const second = await service.createPeriod(actor, org, '2026-02', { ...policy, rounding: 'half-up' });
    expect((await service.calculate(actor, org, second.id, 0)).totals).toHaveProperty('basic', '1.01');
  });
  it('consumes rounded exclusion results consistently at a halfway boundary', async () => {
    await service.saveProfile(actor, org, profile({ basic_salary: '1.01', allowances: [], deductions: [{ key: 'voluntary', label: 'Voluntary', amount: '0.005', tax_treatment: 'exclude_from_draft_taxable' }], employer_contributions: [] }));
    const period = await service.createPeriod(actor, org, '2026-01', policy);
    const result = await service.calculate(actor, org, period.id, 0);
    expect(result.totals).toMatchObject({ deductions: '0.00', draft_net: '1.01', draft_taxable: '1.01' });
  });
  it('selects compensation effective at period start and preserves prior snapshots', async () => {
    const january = await ready(); await service.calculate(actor, org, january.id, 0);
    const original = clone(repo.results[0]);
    await service.saveProfile(actor, org, profile({ effective_from: '2026-02-01', basic_salary: '2.10' }));
    const february = await service.createPeriod(actor, org, '2026-02', policy);
    expect((await service.calculate(actor, org, february.id, 0)).totals).toHaveProperty('basic', '2.10');
    expect(repo.results.find(r => r.period_id === january.id)).toEqual(original);
  });
  it('refuses mid-period changes and new starters rather than inventing proration', async () => {
    const period = await ready();
    await service.saveProfile(actor, org, profile({ effective_from: '2026-01-15', basic_salary: '2' }));
    await expect(service.calculate(actor, org, period.id, 0)).rejects.toThrow('PAYROLL_PRORATION_REQUIRED');
    expect(repo.results).toHaveLength(0);
  });
  it('does not silently omit an employee whose first compensation starts inside the month', async () => {
    await service.saveProfile(actor, org, profile({ effective_from: '2026-01-15' }));
    const period = await service.createPeriod(actor, org, '2026-01', policy);
    await expect(service.calculate(actor, org, period.id, 0)).rejects.toThrow('PAYROLL_PRORATION_REQUIRED');
    expect(repo.results).toHaveLength(0);
  });
  it('corrects draft compensation by appending a same-effective-date version and invalidating obsolete results', async () => {
    const period = await ready(); await service.calculate(actor, org, period.id, 0);
    const first = clone(repo.profiles[0]);
    const corrected = await service.saveProfile(actor, org, profile({ basic_salary: '2.10' }));
    expect(corrected.version).toBe(2); expect(repo.profiles[0]).toEqual(first);
    expect(repo.periods[0].status).toBe('draft'); expect(repo.results).toHaveLength(0);
    expect((await service.calculate(actor, org, period.id, 2)).totals).toHaveProperty('basic', '2.10');
  });
  it('rejects excessive deductions and leaves previous results unchanged on failure', async () => {
    const period = await ready(); await service.calculate(actor, org, period.id, 0);
    const previous = clone(repo.results);
    repo.profiles[0].deductions = [{ key: 'bad', label: 'Bad', amount: '999', tax_treatment: 'ordinary' }];
    await expect(service.calculate(actor, org, period.id, 1)).rejects.toThrow('PAYROLL_CALCULATION_FAILED');
    expect(repo.results).toEqual(previous);
  });
  it('rejects inactive eligible members and allows explicit offboarding of an excluded member', async () => {
    const period = await ready(); roster[0].status = 'disabled';
    await expect(service.calculate(actor, org, period.id, 0)).rejects.toThrow('PAYROLL_INACTIVE_MEMBER');
    await expect(service.saveProfile(actor, org, profile({ effective_from: '2026-02-01', employment_status: 'terminated', eligible: false }))).resolves.toHaveProperty('eligible', false);
  });
  it.each(['employee', 'manager'] as const)('denies payroll reads/writes to %s', async deniedRole => {
    role = deniedRole;
    await expect(service.overview(actor, org)).rejects.toThrow('PAYROLL_FORBIDDEN');
    await expect(service.saveProfile(actor, org, profile())).rejects.toThrow('PAYROLL_FORBIDDEN');
  });
  it('rejects cross-tenant actors, records and inactive organizations', async () => {
    const period = await ready();
    await expect(service.details(actor, 'org-b', period.id)).rejects.toThrow('PAYROLL_FORBIDDEN');
    await expect(service.details(actor, org, 'foreign-period')).rejects.toThrow('PAYROLL_NOT_FOUND');
    active = false; await expect(service.overview(actor, org)).rejects.toThrow('PAYROLL_FORBIDDEN');
  });
  it('prevents concurrent duplicate processing and rejects stale source versions', async () => {
    const period = await ready();
    const attempts = await Promise.allSettled([service.calculate(actor, org, period.id, 0), service.calculate(actor, org, period.id, 0)]);
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1); expect(attempts.filter(a => a.status === 'rejected')).toHaveLength(1);
    expect(repo.results).toHaveLength(1);
    repo.beforeCommit = () => { repo.profiles.push({ ...repo.profiles[0], id: 'changed-source', version: 2, effective_from: '2026-02-01' }); };
    await expect(service.calculate(actor, org, period.id, 1)).rejects.toThrow('PAYROLL_CONFLICT');
    expect(repo.results).toHaveLength(1);
  });
  it('blocks approval/finalization until statutory review and existing workflow binding are approved', async () => {
    const period = await ready(); await service.calculate(actor, org, period.id, 0);
    for (const target of ['under_review', 'approved', 'finalized'] as const) await expect(service.transition(actor, org, period.id, target)).rejects.toThrow('PAYROLL_REVIEW_BLOCKED');
    expect(repo.periods[0].status).toBe('calculated');
  });
  it('requires an approved statutory snapshot, exact net confirmation, current revision and payroll permission before finalization', async () => {
    const period = await ready(); await service.calculate(actor, org, period.id, 0);
    let calls = 0;
    (repo as PayrollRepository).authorizePayment = async (_org, _actor, approved, net) => {
      calls++; expect(approved.status).toBe('approved'); expect(net).toBe('100.00');
      return { organization_id: org, period_id: approved.id, approval_instance_id: 'approval', snapshot_hash: approved.snapshot_hash!, net_pay: net, approved_by: actor, approved_at: '' };
    };
    (repo as PayrollRepository).finalizePeriod = async (_org, _actor, approved, net) => {
      calls++; expect(approved.status).toBe('approved'); expect(net).toBe('100.00');
      return { ...approved, status: 'finalized', revision: approved.revision + 1, finalized_by: actor, finalized_at: '' };
    };
    await expect(service.finalize(actor, org, period.id, 1, '100.00')).rejects.toThrow('PAYROLL_NOT_READY');
    Object.assign(repo.periods[0], { status: 'approved', statutory_status: 'calculated', totals: { net_pay: '100.00' }, revision: 2 });
    await expect(service.authorizePayment(actor, org, period.id, 1, '100.00')).rejects.toThrow('PAYROLL_CONFLICT');
    await expect(service.finalize(actor, org, period.id, 2, '99.00')).rejects.toThrow('PAYROLL_CONFLICT');
    await expect(service.finalize(actor, org, period.id, 2, 100)).rejects.toThrow('PAYROLL_CONFLICT');
    role = 'employee';
    await expect(service.finalize(actor, org, period.id, 2, '100.00')).rejects.toThrow('PAYROLL_FORBIDDEN');
    expect(calls).toBe(0);
    role = 'business_admin';
    await service.authorizePayment(actor, org, period.id, 2, '100.00');
    await service.finalize(actor, org, period.id, 2, '100.00');
    expect(calls).toBe(2);
  });
  it('refuses recalculation or policy changes of immutable finalized results', async () => {
    const period = await ready(); await service.calculate(actor, org, period.id, 0);
    repo.periods[0].status = 'finalized'; const before = clone(repo.results);
    await expect(service.calculate(actor, org, period.id, 1)).rejects.toThrow('PAYROLL_IMMUTABLE');
    await expect(service.configurePeriod(actor, org, period.id, 1, policy)).rejects.toThrow('PAYROLL_IMMUTABLE');
    expect(repo.results).toEqual(before);
  });
  it('refuses foreign compensation sources in the pure server calculator', async () => {
    const period = await ready(); const rows = clone(repo.profiles); rows[0].organization_id = 'org-b';
    expect(() => calculatePayrollDraft(period, rows, roster, 'Synthetic')).toThrow('PAYROLL_FORBIDDEN');
  });
});
