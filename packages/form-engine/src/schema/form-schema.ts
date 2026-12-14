import { FieldDefinition } from './fields';
import { FormTabUnion } from './tabs';
import { RuleDefinition } from './rules';
import { WorkflowDefinition } from './workflow';
import { ListViewDefinition } from './list-view';
import type { FormulaPinSet } from './reusable-formulas';

export interface FormMetadata {
  id: string;
  key: string;
  title: string;
  description?: string;
  schemaVersion: 1;
}

export interface HeaderSectionDefinition {
  id: string;
  key: string;
  title: string;
  order: number;
  width?: 'full' | 'half' | 'third' | 'quarter';
  fields: FieldDefinition[];
}

export interface HeaderDefinition {
  columns?: number;
  sections: HeaderSectionDefinition[];
}

export interface FormPermissionDefinition {
  createRoles?: string[];
  readOwnRoles?: string[];
  readAllRoles?: string[];
  manageFormRoles?: string[];
}

export interface PublicFormSettings {
  enabled?: boolean;
  customSlug?: string;
  allowAnonymousSubmissions?: boolean;
  requireCaptcha?: boolean;
  expiryDate?: string;
  successTitle?: string;
  successMessage?: string;
}

export interface FormSettings {
  /** Plain-text PDF template pinned inside each immutable published form version. */
  documentTemplate?: {
    kind: string;
    title: string;
    body: string;
    recipientFieldKey: string;
  };
  allowDrafts?: boolean;
  publicAccess?: PublicFormSettings;
  referenceNumber?: {
    enabled?: boolean;
    prefix?: string;
    suffix?: string;
    sequenceLength?: number;
  };
  notifications?: {
    emailOnSubmit?: boolean;
    emailOnApprove?: boolean;
    emailOnReject?: boolean;
    // Legacy / extended properties preserved for backward compatibility
    onSubmit?: boolean;
    onApproval?: boolean;
    onRejection?: boolean;
    onReturn?: boolean;
    [key: string]: unknown;
  };
}

export interface FormSchemaV1 {
  schemaVersion: 1;
  form: FormMetadata;
  header: HeaderDefinition;
  tabs: FormTabUnion[];
  rules: RuleDefinition[];
  workflow: WorkflowDefinition | null;
  listView: ListViewDefinition;
  permissions: FormPermissionDefinition;
  settings: FormSettings;
  /** Optional pinned formula closure; absent on existing saved schemas. */
  formulaPins?: FormulaPinSet[];
}
