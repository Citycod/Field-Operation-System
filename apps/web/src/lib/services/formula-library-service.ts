import { createHash, randomUUID } from 'node:crypto';
import {
  validateFormulaPinSet,
  type FormulaPinSet,
  type FormulaVersionSnapshot,
  type FormSchemaV1,
  schemaReusableFormulaVersionIds,
} from '@field/form-engine';
import type { FormulaAccessRow, FormulaVersionRow } from '@field/types';
import type { MembershipRepository } from '../repositories/membership-repository';
import type { FormulaRepository } from '../repositories/formula-repository';
import { hasPermission } from '../permissions/permissions';
import { compileCustomCode, customCodeCompilerVersion, executeCustomCode, executePinnedCode, type CustomCodeLanguage, type CustomCodeOutputType } from './custom-code-service';

export type FormulaDraftContent = Pick<FormulaVersionSnapshot, 'expression' | 'parameters' | 'output' | 'dependencies'> & { code?: string; codeLanguage?: 'javascript' | 'typescript'; authoringMode?: 'easy' | 'advanced' };

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashFormulaSnapshot(snapshot: Omit<FormulaVersionSnapshot, 'contentHash'>): string {
  const { contentHash: _ignored, testAttestation: _test, ...content } = snapshot as FormulaVersionSnapshot & { testAttestation?: unknown };
  return `sha256:${createHash('sha256').update(canonical(content)).digest('hex')}`;
}

function assertSnapshot(row: FormulaVersionRow): FormulaVersionSnapshot {
  const snapshot = row.snapshot_jsonb as unknown as FormulaVersionSnapshot;
  if (!snapshot || snapshot.id !== row.id || snapshot.formulaId !== row.formula_id ||
      snapshot.version !== row.version_number || !['expression-v2', 'quickjs-v1'].includes(snapshot.engineVersion) ||
      snapshot.contentHash !== hashFormulaSnapshot(snapshot)) {
    throw new Error(`FORMULA_INTEGRITY: Published formula version ${row.id} failed its identity or content hash check.`);
  }
  if (snapshot.engineVersion === 'quickjs-v1' &&
      (!snapshot.code || snapshot.source !== snapshot.code || !snapshot.codeLanguage ||
       !snapshot.compiledCode || snapshot.compiledJs !== snapshot.compiledCode ||
       !snapshot.compilerVersion || snapshot.compiledCode !== compileCustomCode(snapshot.code, snapshot.codeLanguage,
         snapshot.authoringMode ?? 'advanced', snapshot.parameters.map(parameter => parameter.key)) ||
       snapshot.compilerVersion !== customCodeCompilerVersion(snapshot.codeLanguage, snapshot.authoringMode ?? 'advanced') ||
       (snapshot.authoringMode === 'easy' && snapshot.transformVersion !== 'easy-decimal-v1'))) {
    throw new Error(`FORMULA_INTEGRITY: Published code version ${row.id} differs from its compiled source.`);
  }
  return snapshot;
}

function snapshotFor(row: Pick<FormulaVersionRow, 'id' | 'formula_id' | 'version_number'>, content: FormulaDraftContent): FormulaVersionSnapshot {
  const customCode = content.code !== undefined;
  let compiledCode: string | undefined;
  if (customCode) {
    if (!content.codeLanguage) throw new Error('Custom code language is required.');
    compiledCode = compileCustomCode(content.code!, content.codeLanguage, content.authoringMode ?? 'advanced', content.parameters.map(parameter => parameter.key));
    if (content.dependencies.length) throw new Error('Custom code formulas cannot contain nested formula dependencies yet.');
  }
  const base = {
    id: row.id,
    formulaId: row.formula_id,
    version: row.version_number,
    engineVersion: customCode ? 'quickjs-v1' as const : 'expression-v2' as const,
    expression: customCode ? '' : content.expression,
    ...(customCode ? {
      code: content.code, source: content.code, codeLanguage: content.codeLanguage,
      ...(content.authoringMode === 'easy' ? { authoringMode: 'easy' as const, transformVersion: 'easy-decimal-v1' } : {}),
      compiledCode, compiledJs: compiledCode,
      compilerVersion: customCodeCompilerVersion(content.codeLanguage!, content.authoringMode ?? 'advanced'),
    } : {}),
    parameters: content.parameters,
    output: content.output,
    dependencies: content.dependencies,
  };
  return { ...base, contentHash: hashFormulaSnapshot(base) };
}

export async function verifyPublishedFormulaPins(repository: FormulaRepository, organizationId: string, schema: FormSchemaV1): Promise<void> {
  const pins = schema.formulaPins ?? [];
  const used = schemaReusableFormulaVersionIds(schema);
  for (const id of used) if (!pins.some(pin => pin.rootVersionId === id)) {
    throw new Error(`FORMULA_UNAVAILABLE: Form has no pinned formula version ${id}.`);
  }
  if (pins.some(pin => !used.includes(pin.rootVersionId))) throw new Error('FORMULA_INTEGRITY: Form contains an unused formula pin.');
  for (const pin of pins) {
    validateFormulaPinSet(pin);
    for (const version of pin.versions) {
      const stored = await repository.getVersion(organizationId, version.id);
      if (!stored || !['published', 'archived'].includes(stored.status) || stored.revoked_at) {
        throw new Error(`FORMULA_UNAVAILABLE: Pinned formula version ${version.id} is missing or revoked.`);
      }
      const snapshot = assertSnapshot(stored);
      if (canonical(snapshot) !== canonical(version)) {
        throw new Error(`FORMULA_INTEGRITY: Pinned formula version ${version.id} differs from the library record.`);
      }
    }
  }
}

export class FormulaLibraryService {
  constructor(
    private readonly repository: FormulaRepository,
    private readonly memberships: MembershipRepository,
  ) {}

  private async authorize(userId: string, organizationId: string, permission: 'formulas.author' | 'formulas.publish' | 'formulas.manage_access' | 'formulas.use') {
    const member = await this.memberships.findUserMembershipInOrg(userId, organizationId);
    if (!member || member.status !== 'active' || !hasPermission(member.role_key, permission)) {
      throw new Error(`Unauthorized: ${permission} is not granted in this organization.`);
    }
    return member;
  }

  async testCustomCode(userId: string, organizationId: string, source: string, language: CustomCodeLanguage, inputs: Record<string, unknown>, outputType: CustomCodeOutputType) {
    await this.authorize(userId, organizationId, 'formulas.author');
    return executeCustomCode(source, language, inputs, outputType);
  }

  async testDraftCode(userId: string, organizationId: string, versionId: string, inputs: Record<string, unknown>) {
    await this.authorize(userId, organizationId, 'formulas.author');
    const row = await this.repository.getVersion(organizationId, versionId);
    if (!row || row.status !== 'draft') throw new Error('Formula draft not found.');
    const snapshot = assertSnapshot(row);
    if (snapshot.engineVersion !== 'quickjs-v1') throw new Error('Only code formula drafts require code testing.');
    for (const parameter of snapshot.parameters) {
      const value = inputs[parameter.key];
      if (parameter.required && (value === undefined || value === null || value === ''))
        throw new Error(`${parameter.key} is missing. Enter a sample value before testing.`);
    }
    const inputHash = createHash('sha256').update(canonical(inputs)).digest('hex');
    try {
      const tested = await executeCustomCode(snapshot.compiledCode!, 'javascript', inputs, snapshot.output.type);
      const attestation = { sourceHash: snapshot.contentHash, inputHash, passed: true, resultHash: createHash('sha256').update(canonical(tested.value)).digest('hex') };
      const stored = { ...snapshot, testAttestation: attestation } as FormulaVersionSnapshot & { testAttestation: typeof attestation };
      await this.repository.updateDraft(organizationId, versionId, userId, stored as unknown as FormulaVersionRow['snapshot_jsonb']);
      return { value: tested.value, durationMs: tested.durationMs, passed: true };
    } catch (error) {
      const attestation = { sourceHash: snapshot.contentHash, inputHash, passed: false, resultHash: null };
      const stored = { ...snapshot, testAttestation: attestation } as FormulaVersionSnapshot & { testAttestation: typeof attestation };
      await this.repository.updateDraft(organizationId, versionId, userId, stored as unknown as FormulaVersionRow['snapshot_jsonb']);
      throw error;
    }
  }

  async testPinnedCode(userId: string, organizationId: string, versionId: string, inputs: Record<string, unknown>) {
    await this.authorize(userId, organizationId, 'formulas.author');
    const row = await this.repository.getVersion(organizationId, versionId);
    if (!row || !['published', 'archived'].includes(row.status) || row.revoked_at) throw new Error('FORMULA_UNAVAILABLE: Published code version is unavailable.');
    return { value: await executePinnedCode({ version: assertSnapshot(row), inputs }) };
  }

  private async canUseFormula(organizationId: string, formulaId: string, role: string) {
    if (role === 'super_admin' || role === 'business_admin') return true;
    return (await this.repository.listAccess(organizationId, formulaId)).some(grant => grant.role_key === role);
  }

  async list(userId: string, organizationId: string) {
    const member = await this.authorize(userId, organizationId, 'formulas.use');
    const formulas = await this.repository.listDefinitions(organizationId);
    if (member.role_key === 'super_admin' || member.role_key === 'business_admin') return formulas;
    return (await Promise.all(formulas.map(async formula => await this.canUseFormula(organizationId, formula.id, member.role_key) ? formula : null)))
      .filter((formula): formula is NonNullable<typeof formula> => formula !== null);
  }

  async detail(userId: string, organizationId: string, formulaId: string) {
    const member = await this.authorize(userId, organizationId, 'formulas.use');
    const formula = await this.repository.getDefinition(organizationId, formulaId);
    if (!formula || !await this.canUseFormula(organizationId, formulaId, member.role_key)) throw new Error('Formula not found in this organization.');
    const versions = await this.repository.listVersions(organizationId, formulaId);
    return { formula, versions: hasPermission(member.role_key, 'formulas.author') ? versions : versions.filter(version => version.status !== 'draft') };
  }

  async create(userId: string, organizationId: string, name: string, description: string, content: FormulaDraftContent) {
    await this.authorize(userId, organizationId, 'formulas.author');
    if (!name.trim() || name.trim().length > 120 || description.length > 2000) throw new Error('Formula name or description is invalid.');
    const formulaId = randomUUID(), versionId = randomUUID();
    const snapshot = snapshotFor({ id: versionId, formula_id: formulaId, version_number: 1 }, content);
    await this.resolveClosure(organizationId, snapshot, true);
    const { formula, version } = await this.repository.createWithDraft({ formulaId, versionId, organizationId, actorId: userId,
      name: name.trim(), description: description.trim(), snapshot: snapshot as unknown as FormulaVersionRow['snapshot_jsonb'] });
    return { formula, version };
  }

  async editMetadata(userId: string, organizationId: string, formulaId: string, name: string, description: string) {
    await this.authorize(userId, organizationId, 'formulas.author');
    if (!name.trim() || name.trim().length > 120 || description.length > 2000) throw new Error('Formula name or description is invalid.');
    const formula = await this.repository.updateDefinition(organizationId, formulaId, userId, { name: name.trim(), description: description.trim() });
    return formula;
  }

  private async resolveClosure(organizationId: string, root: FormulaVersionSnapshot, selection: boolean): Promise<FormulaPinSet> {
    const versions = new Map<string, FormulaVersionSnapshot>([[root.id, root]]);
    const visiting = new Set<string>();
    const visit = async (snapshot: FormulaVersionSnapshot): Promise<void> => {
      if (visiting.has(snapshot.id)) throw new Error(`CIRCULAR_CALCULATION: Formula ${snapshot.id} depends on itself.`);
      visiting.add(snapshot.id);
      for (const dep of snapshot.dependencies) {
        const row = await this.repository.getVersion(organizationId, dep.formulaVersionId);
        if (!row || row.revoked_at || (selection ? row.status !== 'published' : !['published', 'archived'].includes(row.status))) {
          throw new Error(`FORMULA_UNAVAILABLE: Nested formula ${dep.formulaVersionId} cannot be used.`);
        }
        const child = assertSnapshot(row);
        versions.set(child.id, child);
        if (!visiting.has(child.id)) await visit(child);
        else throw new Error(`CIRCULAR_CALCULATION: Formula ${child.id} depends on itself.`);
      }
      visiting.delete(snapshot.id);
    };
    await visit(root);
    const pin = { rootVersionId: root.id, versions: [...versions.values()] };
    validateFormulaPinSet(pin);
    return pin;
  }

  async editDraft(userId: string, organizationId: string, versionId: string, content: FormulaDraftContent) {
    await this.authorize(userId, organizationId, 'formulas.author');
    const row = await this.repository.getVersion(organizationId, versionId);
    if (!row || row.status !== 'draft') throw new Error('Formula draft not found. Published versions are immutable.');
    const snapshot = snapshotFor(row, content);
    await this.resolveClosure(organizationId, snapshot, true);
    const saved = await this.repository.updateDraft(organizationId, versionId, userId, snapshot as unknown as FormulaVersionRow['snapshot_jsonb']);
    return saved;
  }

  async publish(userId: string, organizationId: string, versionId: string) {
    await this.authorize(userId, organizationId, 'formulas.publish');
    const row = await this.repository.getVersion(organizationId, versionId);
    if (!row || row.status !== 'draft') throw new Error('Formula draft not found.');
    const snapshot = assertSnapshot(row);
    if (snapshot.engineVersion === 'quickjs-v1') {
      compileCustomCode(snapshot.code!, snapshot.codeLanguage!, snapshot.authoringMode ?? 'advanced', snapshot.parameters.map(parameter => parameter.key));
      const attestation = (snapshot as FormulaVersionSnapshot & { testAttestation?: { sourceHash: string; passed: boolean } }).testAttestation;
      if (!attestation?.passed || attestation.sourceHash !== snapshot.contentHash) throw new Error('FORMULA_TEST_REQUIRED: Run a passing test for the current code source before publishing.');
    }
    await this.resolveClosure(organizationId, snapshot, true);
    const published = await this.repository.publish(organizationId, versionId, userId);
    return published;
  }

  async createNextDraft(userId: string, organizationId: string, formulaId: string) {
    await this.authorize(userId, organizationId, 'formulas.author');
    const versions = await this.repository.listVersions(organizationId, formulaId);
    if (!versions.length || versions.some(v => v.status === 'draft')) throw new Error('No published source, or this formula already has a draft.');
    const current = versions.find(v => v.status === 'published' && !v.revoked_at);
    if (!current) throw new Error('No selectable published source version.');
    const source = assertSnapshot(current);
    const id = randomUUID(), number = Math.max(...versions.map(v => v.version_number)) + 1;
    const snapshot = snapshotFor({ id, formula_id: formulaId, version_number: number }, source);
    const draft = await this.repository.createVersion({ id, organization_id: organizationId, formula_id: formulaId, version_number: number, snapshot_jsonb: snapshot as unknown as FormulaVersionRow['snapshot_jsonb'], created_by: userId });
    return draft;
  }

  async archive(userId: string, organizationId: string, versionId: string) {
    await this.authorize(userId, organizationId, 'formulas.publish');
    const archived = await this.repository.archive(organizationId, versionId, userId);
    return archived;
  }

  async revoke(userId: string, organizationId: string, versionId: string, reason: string) {
    await this.authorize(userId, organizationId, 'formulas.manage_access');
    if (!reason.trim() || reason.length > 500) throw new Error('A short revocation reason is required.');
    const revoked = await this.repository.revoke(organizationId, versionId, userId, reason.trim());
    return revoked;
  }

  async setRoleAccess(userId: string, organizationId: string, formulaId: string, role: FormulaAccessRow['role_key'], enabled: boolean) {
    await this.authorize(userId, organizationId, 'formulas.manage_access');
    if (!['manager', 'employee'].includes(role)) throw new Error('Administrator access is inherent and cannot be removed.');
    if (!await this.repository.getDefinition(organizationId, formulaId)) throw new Error('Formula not found.');
    if (enabled) await this.repository.grantRole({ organization_id: organizationId, formula_id: formulaId, role_key: role, granted_by: userId });
    else await this.repository.revokeRole(organizationId, formulaId, role, userId);
  }

  async roleAccess(userId: string, organizationId: string, formulaId: string) {
    await this.authorize(userId, organizationId, 'formulas.manage_access');
    if (!await this.repository.getDefinition(organizationId, formulaId)) throw new Error('Formula not found.');
    return this.repository.listAccess(organizationId, formulaId);
  }

  async selectableVersions(userId: string, organizationId: string) {
    const formulas = await this.list(userId, organizationId);
    return (await Promise.all(formulas.map(async formula => ({
      formula,
      versions: (await this.repository.listVersions(organizationId, formula.id)).filter(v => v.status === 'published' && !v.revoked_at),
    })))).filter(item => item.versions.length);
  }

  async pinForForm(userId: string, organizationId: string, versionId: string): Promise<FormulaPinSet> {
    const member = await this.authorize(userId, organizationId, 'formulas.use');
    const row = await this.repository.getVersion(organizationId, versionId);
    if (!row || row.status !== 'published' || row.revoked_at || !await this.canUseFormula(organizationId, row.formula_id, member.role_key)) throw new Error('Formula version is not available for new form versions.');
    const pin = await this.resolveClosure(organizationId, assertSnapshot(row), true);
    for (const version of pin.versions) if (!await this.canUseFormula(organizationId, version.formulaId, member.role_key)) {
      throw new Error(`Formula version ${version.id} is not available for new form versions.`);
    }
    return pin;
  }
}
