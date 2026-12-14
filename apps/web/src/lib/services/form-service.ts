import { FormRepository, FormEntity, FormVersionEntity } from '../repositories/form-repository';
import { MembershipRepository } from '../repositories/membership-repository';
import { SubmissionRepository } from '../repositories/submission-repository';
import type { AuditLogWriter } from '../repositories/audit-log-repository';
import {
  validateDraftSchema,
  validatePublishableSchema,
  workflowHasUserAssignees,
  normalizeWorkflowDefinition,
  FormSchemaV1,
  generateUniqueFieldKey,
  schemaReusableFormulaVersionIds,
} from '@field/form-engine';
import type { FormulaLibraryService } from './formula-library-service';
import { OrganizationMembership, OrganizationMemberRosterItem } from '@field/types';
import {
  buildFormExportEnvelope,
  parseAndValidateImportPayload,
  type FormExportEnvelope,
} from '../forms/portability';

export type FormAction =
  | 'manage_form'
  | 'publish_form'
  | 'create_submission'
  | 'read_own_submission'
  | 'read_all_submissions';

export interface AuthorizeFormResult {
  membership: OrganizationMembership;
  form: FormEntity;
  version?: FormVersionEntity | null;
}

export class FormService {
  constructor(
    private formRepository: FormRepository,
    private membershipRepository: MembershipRepository,
    private submissionRepository?: SubmissionRepository,
    private auditLogWriter?: AuditLogWriter,
    private formulaLibrary?: FormulaLibraryService,
  ) {}

  private async recordAudit(params: {
    organizationId: string;
    userId: string;
    eventType: string;
    entityType: string;
    entityId: string;
    action: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    if (!this.auditLogWriter) return;
    await this.auditLogWriter.recordEvent({
      organization_id: params.organizationId,
      actor_id: params.userId,
      actor_kind: 'authenticated_member',
      event_type: params.eventType,
      entity_type: params.entityType,
      entity_id: params.entityId,
      action: params.action,
      metadata: params.metadata,
    });
  }

  private async checkMembership(userId: string, organizationId: string): Promise<OrganizationMembership> {
    const membership = await this.membershipRepository.findUserMembershipInOrg(userId, organizationId);
    if (!membership || membership.status !== 'active' || !['business_admin', 'super_admin'].includes(membership.role_key)) {
      throw new Error(`Unauthorized: User ${userId} does not have active form-management permission in organization ${organizationId}`);
    }
    return membership;
  }

  async authorizeFormAction(params: {
    userId: string;
    organizationId: string;
    formId: string;
    action: FormAction;
  }): Promise<AuthorizeFormResult> {
    const membership = await this.membershipRepository.findUserMembershipInOrg(
      params.userId,
      params.organizationId,
    );
    if (!membership || membership.status !== 'active') {
      throw new Error(
        `Unauthorized: User ${params.userId} is not an active member of organization ${params.organizationId}`,
      );
    }

    const form = await this.formRepository.getFormById(
      params.formId,
      params.organizationId,
    );
    if (!form || form.organization_id !== params.organizationId) {
      throw new Error(
        `Form not found or inaccessible in organization ${params.organizationId}`,
      );
    }

    const isPlatformAdmin = ['super_admin', 'business_admin'].includes(membership.role_key);

    if (params.action === 'publish_form') {
      if (!isPlatformAdmin) {
        throw new Error(
          `Unauthorized: Only business_admin and super_admin are authorized to publish forms.`,
        );
      }
      return { membership, form };
    }

    if (params.action === 'manage_form') {
      if (isPlatformAdmin) {
        return { membership, form };
      }
      const draft = await this.formRepository.getDraftVersion(
        params.formId,
        params.organizationId,
      );
      const manageRoles =
        (draft?.schema_jsonb as FormSchemaV1 | undefined)?.permissions?.manageFormRoles ??
        ['business_admin', 'super_admin'];
      if (!manageRoles.includes(membership.role_key)) {
        throw new Error(
          `Unauthorized: Role "${membership.role_key}" is not permitted to manage this form.`,
        );
      }
      return { membership, form, version: draft };
    }

    // Submission actions evaluate permissions from the active published version
    const published = await this.formRepository.getPublishedVersion(
      params.formId,
      params.organizationId,
    );
    if (!published) {
      throw new Error('Form does not have an active published version.');
    }

    const perms = (published.schema_jsonb as FormSchemaV1 | undefined)?.permissions || {};

    if (params.action === 'create_submission') {
      const allowed = perms.createRoles ?? ['super_admin', 'business_admin', 'manager', 'employee'];
      if (!allowed.includes(membership.role_key)) {
        throw new Error(
          `Unauthorized: Role "${membership.role_key}" is not permitted to create submissions for this form.`,
        );
      }
      return { membership, form, version: published };
    }

    if (params.action === 'read_all_submissions') {
      const allowed = perms.readAllRoles ?? ['super_admin', 'business_admin', 'manager'];
      if (!allowed.includes(membership.role_key)) {
        throw new Error(
          `Unauthorized: Role "${membership.role_key}" is not permitted to view all submissions for this form.`,
        );
      }
      return { membership, form, version: published };
    }

    if (params.action === 'read_own_submission') {
      const allowed = perms.readOwnRoles ?? ['super_admin', 'business_admin', 'manager', 'employee'];
      if (!allowed.includes(membership.role_key)) {
        throw new Error(
          `Unauthorized: Role "${membership.role_key}" is not permitted to view submissions for this form.`,
        );
      }
      return { membership, form, version: published };
    }

    return { membership, form, version: published };
  }

  async listForms(params: { userId: string; organizationId: string }) {
    await this.checkMembership(params.userId, params.organizationId);
    return this.formRepository.listForms(params.organizationId);
  }

  async getEditableDraft(params: { userId: string; organizationId: string; formId: string }) {
    await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'manage_form',
    });
    const form = await this.formRepository.getFormById(params.formId, params.organizationId);
    if (!form) return null;
    const draft = await this.formRepository.getDraftVersion(params.formId, params.organizationId);

    let hasSubmissions = false;
    if (this.submissionRepository) {
      try {
        const submissions = await this.submissionRepository.listSubmissions({
          organizationId: params.organizationId,
          formId: params.formId,
          pageSize: 1,
        });
        hasSubmissions = (submissions?.totalCount ?? 0) > 0;
      } catch {
        hasSubmissions = false;
      }
    }
    const isLocked = Boolean(form.current_published_version_id || hasSubmissions);

    return { form, draft, isLocked, hasSubmissions };
  }

  async getPublishedForm(params: {
    userId: string;
    organizationId: string;
    formId: string;
    action?: 'create_submission' | 'read_all_submissions' | 'read_own_submission';
  }) {
    const action = params.action ?? 'create_submission';
    const authResult = await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action,
    });
    if (!authResult.version) {
      throw new Error('Form does not have an active published version.');
    }
    return {
      form: authResult.form,
      publishedVersion: authResult.version,
    };
  }

  async getPublishedVersionForPreview(params: {
    userId: string;
    organizationId: string;
    formId: string;
  }) {
    await this.checkMembership(params.userId, params.organizationId);
    const form = await this.formRepository.getFormById(
      params.formId,
      params.organizationId,
    );
    if (!form) {
      throw new Error(`Form not found in organization ${params.organizationId}`);
    }
    const publishedVersion = await this.formRepository.getPublishedVersion(
      params.formId,
      params.organizationId,
    );
    if (!publishedVersion) {
      throw new Error('This form does not have an active published version.');
    }
    return { form, publishedVersion };
  }

  async getPublicPublishedForm(slugOrId: string) {
    const result = await this.formRepository.getPublicForm(slugOrId);
    if (!result) {
      throw new Error('Form not found or unavailable.');
    }

    const { form, publishedVersion } = result;
    const schema = publishedVersion.schema_jsonb;

    if (form.is_public !== true) {
      throw new Error('This form is private and cannot be accessed publicly.');
    }

    const expiryDate = schema?.settings?.publicAccess?.expiryDate;
    if (expiryDate) {
      const expiresAt = Date.parse(expiryDate);
      if (Number.isFinite(expiresAt) && expiresAt < Date.now()) {
        throw new Error('This public form link has expired.');
      }
    }

    // Strip internal configuration (permissions, workflow, list view) before exposing publicly
    const publicSchema: FormSchemaV1 = {
      ...schema,
      permissions: {},
      workflow: null,
      listView: { columns: [] },
    };

    return {
      form: {
        id: form.id,
        key: form.key,
        title: schema?.form?.title || form.title,
        description: schema?.form?.description || form.description,
        is_public: true,
        public_slug: form.public_slug ?? null,
      },
      publishedVersion: {
        id: publishedVersion.id,
        version_number: publishedVersion.version_number,
        schema_version: publishedVersion.schema_version,
        schema_jsonb: publicSchema,
      },
    };
  }

  async setPublicAccess(params: {
    userId: string;
    organizationId: string;
    formId: string;
    isPublic: boolean;
    publicSlug?: string;
  }) {
    const auth = await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'publish_form',
    });

    if (params.isPublic && !auth.form.current_published_version_id) {
      throw new Error('Cannot enable public access before the form has been published.');
    }
    if (params.isPublic && (auth.form.archived_at || auth.form.status !== 'active')) {
      throw new Error('Cannot enable public access on an inactive or archived form.');
    }

    const RESERVED_PUBLIC_SLUGS = new Set([
      'api',
      'login',
      'auth',
      'dashboard',
      'forms',
      'admin',
      'f',
      'dev',
      'business',
      'settings',
      'users',
      'organizations',
      'profile',
      'health',
    ]);

    let normalizedSlug: string | undefined;
    if (params.publicSlug !== undefined) {
      const trimmed = params.publicSlug.trim().toLowerCase();
      if (trimmed.length > 0) {
        if (!/^[a-z0-9][a-z0-9-_]{2,60}$/.test(trimmed)) {
          throw new Error(
            'Public slug must be 3-61 characters and contain only letters, numbers, hyphens, or underscores.',
          );
        }
        if (RESERVED_PUBLIC_SLUGS.has(trimmed)) {
          throw new Error('Public slug uses a reserved platform route name.');
        }
        normalizedSlug = trimmed;
      }
    }

    const previousIsPublic = Boolean(auth.form.is_public);
    const previousPublicSlug = auth.form.public_slug ?? null;

    const updated = await this.formRepository.setFormPublicAccess({
      formId: params.formId,
      organizationId: params.organizationId,
      isPublic: params.isPublic,
      publicSlug: normalizedSlug,
    });

    const changed =
      previousIsPublic !== Boolean(updated.is_public) ||
      previousPublicSlug !== (updated.public_slug ?? null);

    if (changed) {
      await this.recordAudit({
        organizationId: updated.organization_id,
        userId: params.userId,
        eventType: 'form.public_access_updated',
        entityType: 'form',
        entityId: updated.id,
        action: 'set_public_access',
        metadata: {
          is_public: Boolean(updated.is_public),
          has_public_slug: Boolean(updated.public_slug),
          public_slug: updated.public_slug ?? null,
        },
      });
    }

    return updated;
  }

  async createForm(params: {
    userId: string;
    organizationId: string;
    key: string;
    title: string;
    description?: string;
  }) {
    await this.checkMembership(params.userId, params.organizationId);

    const initialSchema: FormSchemaV1 = {
      schemaVersion: 1,
      form: {
        id: `form_${params.key}`,
        key: params.key,
        title: params.title,
        description: params.description,
        schemaVersion: 1,
      },
      header: {
        columns: 2,
        sections: [],
      },
      tabs: [
        {
          id: 'tab_general',
          key: 'general',
          title: 'General Information',
          type: 'form',
          order: 0,
          sections: [],
        },
      ],
      rules: [],
      workflow: null,
      listView: {
        columns: [],
      },
      permissions: {},
      settings: {},
    };

    const draftValidation = validateDraftSchema(initialSchema);
    if (!draftValidation.valid) {
      throw new Error(`Initial schema structure invalid: ${JSON.stringify(draftValidation.errors)}`);
    }

    const created = await this.formRepository.createForm({
      organizationId: params.organizationId,
      key: params.key,
      title: params.title,
      description: params.description,
      createdBy: params.userId,
      initialSchema,
    });

    await this.recordAudit({
      organizationId: created.form.organization_id,
      userId: params.userId,
      eventType: 'form.created',
      entityType: 'form',
      entityId: created.form.id,
      action: 'create_form',
      metadata: {
        form_key: created.form.key,
        version_id: created.version.id,
        version_number: created.version.version_number,
      },
    });

    return created;
  }

  async saveDraft(params: {
    userId: string;
    organizationId: string;
    formId: string;
    versionId: string;
    schema: FormSchemaV1;
    changeNote?: string;
  }) {
    const auth = await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'manage_form',
    });

    // 1. Missing-key fallback: deterministically generate keys for any field, detail column, or section missing a key
    const usedKeys = new Set<string>();
    const collectExistingKeys = (item: { key?: string }) => {
      if (item?.key && typeof item.key === 'string' && item.key.trim().length > 0) {
        usedKeys.add(item.key.trim());
      }
    };

    const usedSectionKeys = new Set<string>();
    const collectExistingSectionKeys = (sec: { key?: string }) => {
      if (sec?.key && typeof sec.key === 'string' && sec.key.trim().length > 0) {
        usedSectionKeys.add(sec.key.trim());
      }
    };

    if (params.schema?.header?.sections) {
      for (const section of params.schema.header.sections) {
        collectExistingSectionKeys(section);
        for (const f of section.fields || []) {
          collectExistingKeys(f);
        }
      }
    }
    if (params.schema?.tabs) {
      for (const tab of params.schema.tabs) {
        if (tab.type === 'form' && tab.sections) {
          for (const section of tab.sections) {
            collectExistingSectionKeys(section);
            for (const f of section.fields || []) {
              collectExistingKeys(f);
            }
          }
        } else if (tab.type === 'details' && tab.configuration?.columns) {
          for (const col of tab.configuration.columns) {
            collectExistingKeys(col);
          }
        }
      }
    }

    const ensureSectionKey = (sec: { id?: string; title?: string; key?: string }) => {
      if (!sec.key || typeof sec.key !== 'string' || !sec.key.trim()) {
        const fallbackKey = generateUniqueFieldKey(sec.title || 'section', usedSectionKeys);
        sec.key = fallbackKey;
        usedSectionKeys.add(fallbackKey);
        console.warn(
          `[FormService] Section "${sec.id || 'unknown'}" (title: "${sec.title || ''}") was missing a key. Generated fallback key: "${fallbackKey}".`,
        );
      }
    };

    const ensureFieldKey = (item: { id?: string; label?: string; key?: string }) => {
      if (!item.key || typeof item.key !== 'string' || !item.key.trim()) {
        const fallbackKey = generateUniqueFieldKey(item.label || 'field', usedKeys);
        item.key = fallbackKey;
        usedKeys.add(fallbackKey);
        console.warn(
          `[FormService] Field "${item.id || 'unknown'}" (label: "${item.label || ''}") was missing a key. Generated fallback key: "${fallbackKey}".`,
        );
      }
    };

    if (params.schema?.header?.sections) {
      for (const section of params.schema.header.sections) {
        ensureSectionKey(section);
        for (const f of section.fields || []) {
          ensureFieldKey(f);
        }
      }
    }
    if (params.schema?.tabs) {
      for (const tab of params.schema.tabs) {
        if (tab.type === 'form' && tab.sections) {
          for (const section of tab.sections) {
            ensureSectionKey(section);
            for (const f of section.fields || []) {
              ensureFieldKey(f);
            }
          }
        } else if (tab.type === 'details' && tab.configuration?.columns) {
          for (const col of tab.configuration.columns) {
            ensureFieldKey(col);
          }
        }
      }
    }

    // 2. Key locking check on locked forms (published or has submissions)
    let hasSubmissions = false;
    if (this.submissionRepository) {
      try {
        const submissions = await this.submissionRepository.listSubmissions({
          organizationId: params.organizationId,
          formId: params.formId,
          pageSize: 1,
        });
        hasSubmissions = (submissions?.totalCount ?? 0) > 0;
      } catch {
        hasSubmissions = false;
      }
    }
    const isLocked = Boolean(auth.form.current_published_version_id || hasSubmissions);

    if (isLocked) {
      // Gather existing field and section keys by ID from current draft and/or published version
      const existingFieldKeys = new Map<string, string>();
      const existingSectionKeys = new Map<string, string>();

      const recordItems = (schemaObj?: FormSchemaV1 | null) => {
        if (!schemaObj) return;
        if (schemaObj.header?.sections) {
          for (const section of schemaObj.header.sections) {
            if (section.id && section.key) existingSectionKeys.set(section.id, section.key);
            for (const f of section.fields || []) {
              if (f.id && f.key) existingFieldKeys.set(f.id, f.key);
            }
          }
        }
        if (schemaObj.tabs) {
          for (const tab of schemaObj.tabs) {
            if (tab.type === 'form' && tab.sections) {
              for (const section of tab.sections) {
                if (section.id && section.key) existingSectionKeys.set(section.id, section.key);
                for (const f of section.fields || []) {
                  if (f.id && f.key) existingFieldKeys.set(f.id, f.key);
                }
              }
            } else if (tab.type === 'details' && tab.configuration?.columns) {
              for (const col of tab.configuration.columns) {
                if (col.id && col.key) existingFieldKeys.set(col.id, col.key);
              }
            }
          }
        }
      };

      const existingDraft = await this.formRepository.getDraftVersion(params.formId, params.organizationId);
      recordItems(existingDraft?.schema_jsonb as FormSchemaV1 | undefined);

      if (auth.form.current_published_version_id) {
        const publishedVersion = await this.formRepository.getPublishedVersion(params.formId, params.organizationId);
        recordItems(publishedVersion?.schema_jsonb as FormSchemaV1 | undefined);
      }

      // Verify that no existing section has changed its key
      const checkSectionNotChanged = (sec: { id?: string; key?: string }) => {
        if (sec.id && existingSectionKeys.has(sec.id)) {
          const oldKey = existingSectionKeys.get(sec.id)!;
          if (oldKey !== sec.key) {
            throw new Error(
              `Cannot modify section key "${oldKey}" to "${sec.key}" because the form is locked (already published or has submissions).`,
            );
          }
        }
      };

      // Verify that no existing field has changed its key
      const checkFieldNotChanged = (item: { id?: string; key?: string }) => {
        if (item.id && existingFieldKeys.has(item.id)) {
          const oldKey = existingFieldKeys.get(item.id)!;
          if (oldKey !== item.key) {
            throw new Error(
              `Cannot modify field key "${oldKey}" to "${item.key}" because the form is locked (already published or has submissions).`,
            );
          }
        }
      };

      if (params.schema?.header?.sections) {
        for (const section of params.schema.header.sections) {
          checkSectionNotChanged(section);
          for (const f of section.fields || []) {
            checkFieldNotChanged(f);
          }
        }
      }
      if (params.schema?.tabs) {
        for (const tab of params.schema.tabs) {
          if (tab.type === 'form' && tab.sections) {
            for (const section of tab.sections) {
              checkSectionNotChanged(section);
              for (const f of section.fields || []) {
                checkFieldNotChanged(f);
              }
            }
          } else if (tab.type === 'details' && tab.configuration?.columns) {
            for (const col of tab.configuration.columns) {
              checkFieldNotChanged(col);
            }
          }
        }
      }
    }

    const draftValidation = validateDraftSchema(params.schema);
    if (!draftValidation.valid) {
      throw new Error(`Draft schema validation failed: ${JSON.stringify(draftValidation.errors)}`);
    }

    const saved = await this.formRepository.saveDraft({
      versionId: params.versionId,
      formId: params.formId,
      organizationId: params.organizationId,
      schema: params.schema,
      changeNote: params.changeNote,
    });

    await this.recordAudit({
      organizationId: saved.organization_id,
      userId: params.userId,
      eventType: 'form.draft_saved',
      entityType: 'form_version',
      entityId: saved.id,
      action: 'save_draft',
      metadata: {
        form_id: saved.form_id,
        version_number: saved.version_number,
        tab_count: Array.isArray(params.schema?.tabs) ? params.schema.tabs.length : 0,
        rule_count: Array.isArray(params.schema?.rules) ? params.schema.rules.length : 0,
        workflow_enabled: Boolean(normalizeWorkflowDefinition(params.schema?.workflow)?.enabled),
        has_change_note: Boolean(params.changeNote?.trim()),
      },
    });

    return saved;
  }

  async publishForm(params: {
    userId: string;
    organizationId: string;
    formId: string;
    versionId: string;
    changeNote?: string;
  }) {
    const auth = await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'publish_form',
    });

    const draft = await this.formRepository.getDraftVersion(params.formId, params.organizationId);
    if (!draft || draft.id !== params.versionId) {
      throw new Error('Specified version is not the active draft for this form.');
    }

    let activeMemberUserIds: Set<string> | undefined;
    if (workflowHasUserAssignees(draft.schema_jsonb?.workflow)) {
      let roster: OrganizationMemberRosterItem[];
      try {
        roster = await this.membershipRepository.getRoster(params.organizationId);
      } catch (err) {
        const reason =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to retrieve organization member roster';
        throw new Error(
          `Cannot publish: Failed to verify active organization members (${reason}).`,
        );
      }

      if (!Array.isArray(roster)) {
        throw new Error(
          'Cannot publish: Failed to verify active organization members (invalid roster response).',
        );
      }

      // Explicitly pass the active Set (even when empty) so workflow validation fails closed.
      activeMemberUserIds = new Set(
        roster
          .filter(
            (m) =>
              m &&
              m.status === 'active' &&
              typeof m.user_id === 'string' &&
              m.user_id.trim().length > 0,
          )
          .map((m) => m.user_id),
      );
    }

    const formulaVersionIds = schemaReusableFormulaVersionIds(draft.schema_jsonb);
    let schemaForPublish = draft.schema_jsonb;
    if (formulaVersionIds.length) {
      if (!this.formulaLibrary) throw new Error('Cannot publish: Formula library verification is unavailable.');
      const formulaPins = await Promise.all(formulaVersionIds.map(versionId =>
        this.formulaLibrary!.pinForForm(params.userId, params.organizationId, versionId)));
      schemaForPublish = { ...draft.schema_jsonb, formulaPins };
    } else if (draft.schema_jsonb.formulaPins?.length) {
      // A cloned draft may retain pins after the calculation is removed.
      schemaForPublish = { ...draft.schema_jsonb, formulaPins: [] };
    }
    const publishValidation = validatePublishableSchema(schemaForPublish, {
      activeMemberUserIds,
      verifiedFormulaPins: formulaVersionIds.length > 0,
    });
    if (!publishValidation.valid) {
      throw new Error(`Cannot publish: Schema has semantic errors: ${JSON.stringify(publishValidation.errors)}`);
    }

    if (schemaForPublish !== draft.schema_jsonb) {
      await this.formRepository.saveDraft({
        versionId: draft.id,
        formId: params.formId,
        organizationId: params.organizationId,
        schema: schemaForPublish,
        changeNote: params.changeNote ?? draft.change_note ?? undefined,
      });
    }

    await this.formRepository.publishVersion({
      formId: params.formId,
      versionId: params.versionId,
      organizationId: params.organizationId,
      userId: params.userId,
      changeNote: params.changeNote,
    });

    const customSlug = draft.schema_jsonb?.settings?.publicAccess?.customSlug
      ?.trim()
      .toLowerCase();
    if (
      customSlug &&
      /^[a-z0-9][a-z0-9-_]{2,60}$/.test(customSlug) &&
      auth.form.public_slug !== customSlug
    ) {
      const updatedForm = await this.formRepository.setFormPublicAccess({
        formId: params.formId,
        organizationId: params.organizationId,
        isPublic: Boolean(auth.form.is_public),
        publicSlug: customSlug,
      });

      await this.recordAudit({
        organizationId: updatedForm.organization_id,
        userId: params.userId,
        eventType: 'form.public_access_updated',
        entityType: 'form',
        entityId: updatedForm.id,
        action: 'sync_public_slug_on_publish',
        metadata: {
          is_public: Boolean(updatedForm.is_public),
          has_public_slug: Boolean(updatedForm.public_slug),
          public_slug: updatedForm.public_slug ?? null,
        },
      });
    }
  }

  async listVersions(params: {
    userId: string;
    organizationId: string;
    formId: string;
  }) {
    await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'manage_form',
    });
    return this.formRepository.listVersions(params.formId, params.organizationId);
  }

  async createDraftFromPublished(params: {
    userId: string;
    organizationId: string;
    formId: string;
  }) {
    await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'manage_form',
    });
    const draft = await this.formRepository.createDraftFromPublished(params);

    await this.recordAudit({
      organizationId: draft.organization_id,
      userId: params.userId,
      eventType: 'form.draft_created',
      entityType: 'form_version',
      entityId: draft.id,
      action: 'create_draft_from_published',
      metadata: {
        form_id: draft.form_id,
        version_number: draft.version_number,
      },
    });

    return draft;
  }

  async exportFormVersion(params: {
    userId: string;
    organizationId: string;
    formId: string;
    versionId: string;
  }): Promise<{ fileName: string; envelope: FormExportEnvelope }> {
    const auth = await this.authorizeFormAction({
      userId: params.userId,
      organizationId: params.organizationId,
      formId: params.formId,
      action: 'manage_form',
    });

    let version: FormVersionEntity | null = null;
    if (typeof this.formRepository.getVersionById === 'function') {
      const found = await this.formRepository.getVersionById(
        params.versionId,
        params.organizationId,
      );
      if (found && found.form_id === params.formId) {
        version = found;
      }
    }
    if (!version) {
      const versions = await this.formRepository.listVersions(
        params.formId,
        params.organizationId,
      );
      version = versions.find((v) => v.id === params.versionId) ?? null;
    }

    if (!version || version.organization_id !== params.organizationId) {
      throw new Error(
        `Form version not found or inaccessible in organization ${params.organizationId}`,
      );
    }

    const safeKey =
      (auth.form.key || 'form').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'form';

    const envelope = buildFormExportEnvelope({
      formKey: auth.form.key,
      formTitle: auth.form.title,
      formDescription: auth.form.description,
      versionNumber: version.version_number,
      schemaVersion: version.schema_version,
      status: version.status,
      schema: version.schema_jsonb,
    });

    await this.recordAudit({
      organizationId: version.organization_id,
      userId: params.userId,
      eventType: 'form.exported',
      entityType: 'form_version',
      entityId: version.id,
      action: 'export_form_version',
      metadata: {
        form_id: auth.form.id,
        form_key: auth.form.key,
        version_number: version.version_number,
        version_status: version.status,
      },
    });

    return {
      fileName: `${safeKey}_v${version.version_number}.form.json`,
      envelope,
    };
  }

  async importFormDefinition(params: {
    userId: string;
    organizationId: string;
    rawPayload: unknown;
    title?: string;
    description?: string;
  }): Promise<{ form: FormEntity; version: FormVersionEntity }> {
    await this.checkMembership(params.userId, params.organizationId);

    const parsed = parseAndValidateImportPayload(params.rawPayload, {
      titleOverride: params.title,
      descriptionOverride: params.description,
    });

    const slugBase =
      parsed.title
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || 'imported_form';
    const randomSuffix =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    const uniqueKey = `${slugBase}_${randomSuffix}`;

    const created = await this.formRepository.createForm({
      organizationId: params.organizationId,
      key: uniqueKey,
      title: parsed.title,
      description: parsed.description,
      createdBy: params.userId,
      initialSchema: {
        ...parsed.schema,
        form: {
          ...parsed.schema.form,
          key: uniqueKey,
          title: parsed.title,
          description: parsed.description,
          schemaVersion: 1,
        },
      },
    });

    const draftSchema: FormSchemaV1 = {
      ...parsed.schema,
      form: {
        ...parsed.schema.form,
        id: created.form.id,
        key: created.form.key,
        title: parsed.title,
        description: parsed.description,
        schemaVersion: 1,
      },
    };

    const savedVersion = await this.formRepository.saveDraft({
      versionId: created.version.id,
      formId: created.form.id,
      organizationId: params.organizationId,
      schema: draftSchema,
      changeNote: 'Imported form definition (Draft v1)',
    });

    await this.recordAudit({
      organizationId: created.form.organization_id,
      userId: params.userId,
      eventType: 'form.imported',
      entityType: 'form',
      entityId: created.form.id,
      action: 'import_form',
      metadata: {
        form_key: created.form.key,
        version_id: savedVersion.id,
        version_number: savedVersion.version_number,
        tab_count: Array.isArray(draftSchema.tabs) ? draftSchema.tabs.length : 0,
        rule_count: Array.isArray(draftSchema.rules) ? draftSchema.rules.length : 0,
        workflow_enabled: Boolean(normalizeWorkflowDefinition(draftSchema.workflow)?.enabled),
      },
    });

    return {
      form: created.form,
      version: savedVersion,
    };
  }
}
