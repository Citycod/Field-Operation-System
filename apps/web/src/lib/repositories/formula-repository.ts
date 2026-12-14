import type { FormulaAccessRow, FormulaDefinitionRow, FormulaVersionRow } from '@field/types';

export interface FormulaRepository {
  listDefinitions(organizationId: string): Promise<FormulaDefinitionRow[]>;
  getDefinition(organizationId: string, formulaId: string): Promise<FormulaDefinitionRow | null>;
  createWithDraft(input: { formulaId: string; versionId: string; organizationId: string; actorId: string; name: string; description: string; snapshot: FormulaVersionRow['snapshot_jsonb'] }): Promise<{ formula: FormulaDefinitionRow; version: FormulaVersionRow }>;
  updateDefinition(organizationId: string, formulaId: string, actorId: string, changes: Pick<FormulaDefinitionRow, 'name' | 'description'>): Promise<FormulaDefinitionRow>;
  listVersions(organizationId: string, formulaId: string): Promise<FormulaVersionRow[]>;
  getVersion(organizationId: string, versionId: string): Promise<FormulaVersionRow | null>;
  createVersion(input: Pick<FormulaVersionRow, 'id' | 'organization_id' | 'formula_id' | 'version_number' | 'snapshot_jsonb' | 'created_by'>): Promise<FormulaVersionRow>;
  updateDraft(organizationId: string, versionId: string, actorId: string, snapshot: FormulaVersionRow['snapshot_jsonb']): Promise<FormulaVersionRow>;
  publish(organizationId: string, versionId: string, userId: string): Promise<FormulaVersionRow>;
  archive(organizationId: string, versionId: string, userId: string): Promise<FormulaVersionRow>;
  revoke(organizationId: string, versionId: string, userId: string, reason: string): Promise<FormulaVersionRow>;
  listAccess(organizationId: string, formulaId: string): Promise<FormulaAccessRow[]>;
  grantRole(input: Pick<FormulaAccessRow, 'organization_id' | 'formula_id' | 'role_key' | 'granted_by'>): Promise<void>;
  revokeRole(organizationId: string, formulaId: string, role: FormulaAccessRow['role_key'], actorId: string): Promise<void>;
}
