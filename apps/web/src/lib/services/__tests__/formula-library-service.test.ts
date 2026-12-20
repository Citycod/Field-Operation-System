import { describe, expect, it } from 'vitest';
import type { FormulaAccessRow, FormulaDefinitionRow, FormulaVersionRow } from '@field/types';
import type { FormulaRepository } from '../../repositories/formula-repository';
import type { MembershipRepository } from '../../repositories/membership-repository';
import { MINIMAL_VALID_SCHEMA, type FormulaVersionSnapshot } from '@field/form-engine';
import { FormulaLibraryService, verifyPublishedFormulaPins } from '../formula-library-service';

const org = 'org-a', admin = 'admin-a', manager = 'manager-a';
const policy = { id: 'approved-sample', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } as const;
const content = { expression: 'amount * rate / 100', parameters: [
  { key: 'amount', type: 'decimal' as const, required: true },
  { key: 'rate', type: 'decimal' as const, required: true },
], output: { type: 'decimal' as const, policy, roundingScope: 'form-result' as const }, dependencies: [] };

class MemoryFormulaRepository implements FormulaRepository {
  definitions = new Map<string, FormulaDefinitionRow>();
  versions = new Map<string, FormulaVersionRow>();
  grants: FormulaAccessRow[] = [];
  async listDefinitions(o: string) { return [...this.definitions.values()].filter(row => row.organization_id === o); }
  async getDefinition(o: string, id: string) { const row = this.definitions.get(id); return row?.organization_id === o ? row : null; }
  async createWithDraft(input: { formulaId: string; versionId: string; organizationId: string; actorId: string; name: string; description: string; snapshot: FormulaVersionRow['snapshot_jsonb'] }) {
    const formula = { id: input.formulaId, organization_id: input.organizationId, name: input.name, description: input.description, created_by: admin, updated_by: null, created_at: 'now', updated_at: 'now' };
    this.definitions.set(formula.id, formula);
    const version = await this.createVersion({ id: input.versionId, organization_id: input.organizationId, formula_id: input.formulaId, version_number: 1, snapshot_jsonb: input.snapshot, created_by: admin });
    return { formula, version };
  }
  async updateDefinition(o: string, id: string, actor: string, changes: Pick<FormulaDefinitionRow, 'name' | 'description'>) {
    const row = await this.getDefinition(o, id); if (!row) throw new Error('not found'); Object.assign(row, changes); return row;
  }
  async listVersions(o: string, id: string) { return [...this.versions.values()].filter(row => row.organization_id === o && row.formula_id === id); }
  async getVersion(o: string, id: string) { const row = this.versions.get(id); return row?.organization_id === o ? row : null; }
  async createVersion(input: Pick<FormulaVersionRow, 'id' | 'organization_id' | 'formula_id' | 'version_number' | 'snapshot_jsonb' | 'created_by'>) {
    const row: FormulaVersionRow = { ...input, status: 'draft', edited_by: null, created_at: 'now', published_at: null, published_by: null, archived_at: null, archived_by: null, revoked_at: null, revoked_by: null, revoke_reason: null };
    this.versions.set(row.id, row); return row;
  }
  async updateDraft(o: string, id: string, actor: string, snapshot: FormulaVersionRow['snapshot_jsonb']) { const row = await this.getVersion(o, id); if (!row || row.status !== 'draft') throw new Error('not found'); row.snapshot_jsonb = snapshot; row.edited_by = actor; return row; }
  async publish(o: string, id: string, actor: string) { const row = await this.getVersion(o, id); if (!row || row.status !== 'draft') throw new Error('not found'); row.status = 'published'; row.published_by = actor; row.published_at = 'now'; return row; }
  async archive(o: string, id: string, actor: string) { const row = await this.getVersion(o, id); if (!row || row.status !== 'published') throw new Error('not found'); row.status = 'archived'; row.archived_by = actor; row.archived_at = 'now'; return row; }
  async revoke(o: string, id: string, actor: string, reason: string) { const row = await this.getVersion(o, id); if (!row) throw new Error('not found'); row.revoked_at = 'now'; row.revoked_by = actor; row.revoke_reason = reason; return row; }
  async listAccess(o: string, id: string) { return this.grants.filter(row => row.organization_id === o && row.formula_id === id); }
  async grantRole(input: Pick<FormulaAccessRow, 'organization_id' | 'formula_id' | 'role_key' | 'granted_by'>) { this.grants.push({ ...input, granted_at: 'now' }); }
  async revokeRole(o: string, id: string, role: FormulaAccessRow['role_key'], actor: string) { this.grants = this.grants.filter(row => row.organization_id !== o || row.formula_id !== id || row.role_key !== role); }
}

const memberships = { findUserMembershipInOrg: async (id: string, o: string) => o === org && [admin, manager].includes(id)
  ? { status: 'active', role_key: id === admin ? 'business_admin' : 'manager' } : null } as MembershipRepository;

describe('tenant formula library', () => {
  it('stores an Easy-mode transform, requires a passing test and rejects a changed artifact', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    const created = await service.create(admin, org, 'Easy gross', 'TEST', {
      expression: '', codeLanguage: 'javascript', authoringMode: 'easy', code: 'return basic + housing;',
      parameters: [{ key: 'basic', type: 'decimal', required: true }, { key: 'housing', type: 'decimal', required: true }],
      output: { type: 'decimal', policy, roundingScope: 'form-result' }, dependencies: [],
    });
    const snapshot = created.version.snapshot_jsonb as unknown as FormulaVersionSnapshot;
    expect(snapshot.transformVersion).toBe('easy-decimal-v1');
    expect(snapshot.compiledCode).toContain('__easy.plus');
    await expect(service.publish(admin, org, created.version.id)).rejects.toThrow(/passing test/i);
    await expect(service.testDraftCode(admin, org, created.version.id, { basic: '0.1' })).rejects.toThrow(/housing is missing/i);
    expect((await service.testDraftCode(admin, org, created.version.id, { basic: '0.1', housing: '0.2' })).value).toBe('0.3');
    await service.publish(admin, org, created.version.id);
    expect((await service.testPinnedCode(admin, org, created.version.id, { basic: '0.1', housing: '0.2' })).value).toBe('0.30');
    (repo.versions.get(created.version.id)!.snapshot_jsonb as unknown as FormulaVersionSnapshot).compiledCode = 'function calculate(){return "1";}';
    await expect(service.testPinnedCode(admin, org, created.version.id, { basic: '0.1', housing: '0.2' })).rejects.toThrow(/INTEGRITY/);
  });
  it('compiles, versions, tests and publishes an isolated TypeScript formula for form use', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    const created = await service.create(admin, org, 'Script tax draft', 'Tenant authored sample only', {
      expression: '', codeLanguage: 'typescript',
      code: 'function calculate(input: { gross: string; rate: string }): string { return new Decimal(input.gross).times(input.rate).div(100).toFixed(2); }',
      parameters: [{ key: 'gross', type: 'decimal', required: true }, { key: 'rate', type: 'decimal', required: true }],
      output: { type: 'decimal', policy, roundingScope: 'form-result' }, dependencies: [],
    });
    const draft = created.version.snapshot_jsonb as unknown as FormulaVersionSnapshot;
    expect(draft.engineVersion).toBe('quickjs-v1');
    expect(draft.codeLanguage).toBe('typescript');
    expect(draft.code).toContain('calculate');
    expect(draft.compiledCode).toContain('function calculate(input)');
    await expect(service.publish(admin, org, created.version.id)).rejects.toThrow(/passing test/i);
    expect((await service.testDraftCode(admin, org, created.version.id, { gross: '1234.56', rate: '7.5' })).value).toBe('92.59');
    await service.publish(admin, org, created.version.id);
    const published = await service.detail(admin, org, created.formula.id);
    expect(published.versions[0].snapshot_jsonb as unknown as FormulaVersionSnapshot).toMatchObject({ engineVersion: 'quickjs-v1', codeLanguage: 'typescript' });
    expect((await service.selectableVersions(admin, org))[0].versions[0].id).toBe(created.version.id);
  });

  it('publishes immutable version pins, preserves archived pins, and blocks revoked versions', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    const { version } = await service.create(admin, org, 'VAT', 'Percentage rate is an explicit input', content);
    await expect(service.pinForForm(admin, org, version.id)).rejects.toThrow(/not available/i);
    await service.publish(admin, org, version.id);
    const pin = await service.pinForForm(admin, org, version.id);
    expect(pin.versions[0].contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    const schema = structuredClone(MINIMAL_VALID_SCHEMA);
    schema.formulaPins = [pin];
    schema.header.sections.push({ id: 'formula-test', key: 'formula-test', title: 'Calculation', order: 0, fields: [
      { id: 'amount', key: 'amount', label: 'Amount', type: 'currency', order: 0 },
      { id: 'vat', key: 'vat', label: 'VAT', type: 'calculated', order: 1, calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable', formulaVersionId: version.id, inputs: { amount: { kind: 'reference', ref: 'fields.amount' }, rate: { kind: 'constant', value: '7.5' } }, policy } } },
    ] });
    await verifyPublishedFormulaPins(repo, org, schema);
    await service.archive(admin, org, version.id);
    await verifyPublishedFormulaPins(repo, org, schema);
    await expect(service.pinForForm(admin, org, version.id)).rejects.toThrow(/not available/i);
    await service.revoke(admin, org, version.id, 'Incorrect statutory rate');
    await expect(verifyPublishedFormulaPins(repo, org, schema)).rejects.toThrow(/revoked/i);
  });

  it('rejects cross-tenant access, unauthorized authors, and tampered snapshot content', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    await expect(service.create(manager, org, 'X', '', content)).rejects.toThrow(/Unauthorized/);
    const { version } = await service.create(admin, org, 'X', '', content);
    await service.publish(admin, org, version.id);
    await expect(service.pinForForm(admin, 'org-b', version.id)).rejects.toThrow(/Unauthorized/);
    const stored = repo.versions.get(version.id)!;
    (stored.snapshot_jsonb as unknown as FormulaVersionSnapshot).expression = 'amount * 999';
    await expect(service.pinForForm(admin, org, version.id)).rejects.toThrow(/INTEGRITY/);
  });

  it('grants use access separately from authoring, publishing and access management', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    const created = await service.create(admin, org, 'Commission', '', content);
    await service.publish(admin, org, created.version.id);
    await expect(service.pinForForm(manager, org, created.version.id)).rejects.toThrow(/not available/i);
    await expect(service.detail(manager, org, created.formula.id)).rejects.toThrow(/not found/i);
    await expect(service.setRoleAccess(manager, org, created.formula.id, 'manager', true)).rejects.toThrow(/Unauthorized/);
    await service.setRoleAccess(admin, org, created.formula.id, 'manager', true);
    expect((await service.pinForForm(manager, org, created.version.id)).rootVersionId).toBe(created.version.id);
    await expect(service.publish(manager, org, created.version.id)).rejects.toThrow(/Unauthorized/);
    await service.setRoleAccess(admin, org, created.formula.id, 'manager', false);
    await expect(service.pinForForm(manager, org, created.version.id)).rejects.toThrow(/not available/i);
  });

  it('resolves nested published versions and rejects circular references', async () => {
    const repo = new MemoryFormulaRepository();
    const service = new FormulaLibraryService(repo, memberships);
    const base = await service.create(admin, org, 'Base', '', content);
    await service.publish(admin, org, base.version.id);
    const nested = await service.create(admin, org, 'Total', '', {
      expression: 'amount + fee', parameters: [{ key: 'amount', type: 'decimal', required: true }],
      output: { type: 'decimal', policy, roundingScope: 'form-result' }, dependencies: [{ alias: 'fee', formulaVersionId: base.version.id, inputs: { amount: { kind: 'reference', ref: 'amount' }, rate: { kind: 'constant', value: '2.5' } } }],
    });
    await service.publish(admin, org, nested.version.id);
    expect((await service.pinForForm(admin, org, nested.version.id)).versions.map(v => v.id)).toEqual([nested.version.id, base.version.id]);
    const bad = await service.createNextDraft(admin, org, base.formula.id);
    await expect(service.editDraft(admin, org, bad.id, { ...content, dependencies: [{ alias: 'self', formulaVersionId: bad.id, inputs: {} }] })).rejects.toThrow(/unavailable|circular/i);
  });
});
