import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '@field/types';
import type { FormulaAccessRow, FormulaDefinitionRow, FormulaVersionRow } from '@field/types';
import type { FormulaRepository } from '../formula-repository';

function required<T>(data: T | null, error: { message: string } | null, operation: string): T {
  if (error || !data) throw new Error(`${operation}: ${error?.message ?? 'Record not found or access denied.'}`);
  return data;
}

export class SupabaseFormulaRepository implements FormulaRepository {
  constructor(private readonly client: SupabaseClient<Database>) {}

  async listDefinitions(organizationId: string) {
    const { data, error } = await this.client.from('formula_definitions').select('*').eq('organization_id', organizationId).order('name');
    if (error) throw new Error(`List formulas: ${error.message}`);
    return data as FormulaDefinitionRow[];
  }
  async getDefinition(organizationId: string, formulaId: string) {
    const { data, error } = await this.client.from('formula_definitions').select('*').eq('organization_id', organizationId).eq('id', formulaId).maybeSingle();
    if (error) throw new Error(`Read formula: ${error.message}`);
    return data as FormulaDefinitionRow | null;
  }
  async createWithDraft(input: { formulaId: string; versionId: string; organizationId: string; actorId: string; name: string; description: string; snapshot: Json }) {
    const { data, error } = await this.client.rpc('create_formula_with_draft', {
      p_organization_id: input.organizationId, p_actor_id: input.actorId, p_formula_id: input.formulaId, p_version_id: input.versionId,
      p_name: input.name, p_description: input.description, p_snapshot: input.snapshot,
    });
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`Create formula: ${error?.message ?? 'Invalid database response.'}`);
    const result = data as { formula?: FormulaDefinitionRow; version?: FormulaVersionRow };
    if (!result.formula || !result.version) throw new Error('Create formula: Invalid database response.');
    return { formula: result.formula, version: result.version };
  }
  async updateDefinition(organizationId: string, formulaId: string, actorId: string, changes: Pick<FormulaDefinitionRow, 'name' | 'description'>) {
    const { data, error } = await this.client.from('formula_definitions').update({ ...changes, updated_by: actorId, updated_at: new Date().toISOString() }).eq('organization_id', organizationId).eq('id', formulaId).select('*').single();
    return required(data, error, 'Edit formula') as FormulaDefinitionRow;
  }
  async listVersions(organizationId: string, formulaId: string) {
    const { data, error } = await this.client.from('formula_versions').select('*').eq('organization_id', organizationId).eq('formula_id', formulaId).order('version_number', { ascending: false });
    if (error) throw new Error(`List formula versions: ${error.message}`);
    return data as FormulaVersionRow[];
  }
  async getVersion(organizationId: string, versionId: string) {
    const { data, error } = await this.client.from('formula_versions').select('*').eq('organization_id', organizationId).eq('id', versionId).maybeSingle();
    if (error) throw new Error(`Read formula version: ${error.message}`);
    return data as FormulaVersionRow | null;
  }
  async createVersion(input: Pick<FormulaVersionRow, 'id' | 'organization_id' | 'formula_id' | 'version_number' | 'snapshot_jsonb' | 'created_by'>) {
    const { data, error } = await this.client.from('formula_versions').insert(input).select('*').single();
    return required(data, error, 'Create formula draft') as FormulaVersionRow;
  }
  async updateDraft(organizationId: string, versionId: string, actorId: string, snapshot: Json) {
    const { data, error } = await this.client.from('formula_versions').update({ snapshot_jsonb: snapshot, edited_by: actorId }).eq('organization_id', organizationId).eq('id', versionId).eq('status', 'draft').select('*').single();
    return required(data, error, 'Edit formula draft') as FormulaVersionRow;
  }
  async publish(organizationId: string, versionId: string, userId: string) {
    const { data, error } = await this.client.from('formula_versions').update({ status: 'published', published_by: userId, published_at: new Date().toISOString() }).eq('organization_id', organizationId).eq('id', versionId).eq('status', 'draft').select('*').single();
    return required(data, error, 'Publish formula') as FormulaVersionRow;
  }
  async archive(organizationId: string, versionId: string, userId: string) {
    const { data, error } = await this.client.from('formula_versions').update({ status: 'archived', archived_by: userId, archived_at: new Date().toISOString() }).eq('organization_id', organizationId).eq('id', versionId).eq('status', 'published').select('*').single();
    return required(data, error, 'Archive formula') as FormulaVersionRow;
  }
  async revoke(organizationId: string, versionId: string, userId: string, reason: string) {
    const { data, error } = await this.client.from('formula_versions').update({ revoked_by: userId, revoked_at: new Date().toISOString(), revoke_reason: reason }).eq('organization_id', organizationId).eq('id', versionId).in('status', ['published', 'archived']).is('revoked_at', null).select('*').single();
    return required(data, error, 'Revoke formula') as FormulaVersionRow;
  }
  async listAccess(organizationId: string, formulaId: string) {
    const { data, error } = await this.client.from('formula_access').select('*').eq('organization_id', organizationId).eq('formula_id', formulaId);
    if (error) throw new Error(`List formula access: ${error.message}`);
    return data as FormulaAccessRow[];
  }
  async grantRole(input: Pick<FormulaAccessRow, 'organization_id' | 'formula_id' | 'role_key' | 'granted_by'>) {
    const { error } = await this.client.from('formula_access').upsert(input, { onConflict: 'formula_id,role_key' });
    if (error) throw new Error(`Grant formula access: ${error.message}`);
  }
  async revokeRole(organizationId: string, formulaId: string, role: FormulaAccessRow['role_key'], actorId: string) {
    const { error } = await this.client.rpc('revoke_formula_role_access', {
      p_organization_id: organizationId, p_formula_id: formulaId, p_role: role, p_actor_id: actorId,
    });
    if (error) throw new Error(`Revoke formula access: ${error.message}`);
  }
}
