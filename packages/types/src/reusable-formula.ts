import type { Json } from './database';

export interface FormulaDefinitionRow {
  id: string;
  organization_id: string;
  name: string;
  description: string;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FormulaVersionRow {
  id: string;
  organization_id: string;
  formula_id: string;
  version_number: number;
  status: 'draft' | 'published' | 'archived';
  snapshot_jsonb: Json;
  created_by: string;
  edited_by: string | null;
  created_at: string;
  published_by: string | null;
  published_at: string | null;
  archived_by: string | null;
  archived_at: string | null;
  revoked_by: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export interface FormulaAccessRow {
  organization_id: string;
  formula_id: string;
  role_key: 'super_admin' | 'business_admin' | 'manager' | 'employee';
  granted_by: string;
  granted_at: string;
}

export type FormulaTable<Row> = {
  Row: { [K in keyof Row]: Row[K] };
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};
