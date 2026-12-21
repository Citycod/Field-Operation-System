import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SubmissionService } from '../submission-service';
import type {
  FormRepository,
  FormEntity,
  FormVersionEntity,
  FormListItem,
} from '../../repositories/form-repository';
import type {
  SubmissionRepository,
  FormSubmissionEntity,
  SubmissionDetailRowEntity,
  SubmissionFilterParams,
  PaginatedSubmissionsResult,
} from '../../repositories/submission-repository';
import type { ApprovalRepository } from '../../repositories/approval-repository';
import type { AuditLogWriter } from '../../repositories/audit-log-repository';
import type { MembershipRepository } from '../../repositories/membership-repository';
import type { OrganizationMembership, PlatformRole, RecordAuditEventInput } from '@field/types';
import { createDefaultFlowWorkflow, type FormSchemaV1 } from '@field/form-engine';
import type { FormulaRepository } from '../../repositories/formula-repository';
import { hashFormulaSnapshot } from '../formula-library-service';
import { compileCustomCode } from '../custom-code-service';

class MockMembershipRepository implements MembershipRepository {
  private memberships = new Map<string, { role_key: PlatformRole; status: 'active' | 'invited' | 'disabled' }>();

  add(userId: string, orgId: string, role_key: PlatformRole = 'business_admin', status: 'active' | 'invited' | 'disabled' = 'active') {
    this.memberships.set(`${userId}:${orgId}`, { role_key, status });
  }

  async findByUserId(): Promise<OrganizationMembership[]> {
    return [];
  }

  async findUserMembershipInOrg(userId: string, organizationId: string): Promise<OrganizationMembership | null> {
    const entry = this.memberships.get(`${userId}:${organizationId}`);
    if (!entry) return null;
    return {
      id: `mem_${userId}`,
      organization_id: organizationId,
      user_id: userId,
      role_key: entry.role_key,
      status: entry.status,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  async getRoster(): Promise<any[]> {
    return [];
  }

  async manageMembership(): Promise<any> {
    throw new Error('Not implemented in mock');
  }
}

class MockFormRepository implements FormRepository {
  public forms = new Map<string, FormEntity>();
  public versions = new Map<string, FormVersionEntity[]>();

  async listForms(organizationId: string): Promise<FormListItem[]> {
    return Array.from(this.forms.values())
      .filter((f) => f.organization_id === organizationId && !f.archived_at)
      .map((f) => {
        const vers = this.versions.get(f.id) || [];
        const draft = vers.find((v) => v.status === 'draft')?.version_number ?? null;
        const pub = vers.find((v) => v.status === 'published')?.version_number ?? null;
        return { ...f, draft_version_number: draft, published_version_number: pub };
      });
  }

  async createForm(): Promise<any> {
    throw new Error('Not implemented');
  }

  async getFormById(id: string, organizationId: string): Promise<FormEntity | null> {
    const f = this.forms.get(id);
    if (!f || f.organization_id !== organizationId) return null;
    return f;
  }

  async getFormByKey(key: string, organizationId: string): Promise<FormEntity | null> {
    for (const f of this.forms.values()) {
      if (f.key === key && f.organization_id === organizationId) return f;
    }
    return null;
  }

  async getDraftVersion(formId: string, organizationId: string): Promise<FormVersionEntity | null> {
    const vers = this.versions.get(formId) || [];
    return vers.find((v) => v.organization_id === organizationId && v.status === 'draft') ?? null;
  }

  async getPublishedVersion(formId: string, organizationId: string): Promise<FormVersionEntity | null> {
    const vers = this.versions.get(formId) || [];
    return (
      vers
        .filter((v) => v.organization_id === organizationId && v.status === 'published')
        .sort((a, b) => b.version_number - a.version_number)[0] ?? null
    );
  }

  async getVersionById(versionId: string, organizationId: string): Promise<FormVersionEntity | null> {
    for (const vers of this.versions.values()) {
      const found = vers.find((v) => v.id === versionId && v.organization_id === organizationId);
      if (found) return found;
    }
    return null;
  }

  async saveDraft(): Promise<any> {
    throw new Error('Not implemented');
  }

  async publishVersion(): Promise<any> {
    throw new Error('Not implemented');
  }

  async listVersions(formId: string, organizationId: string): Promise<FormVersionEntity[]> {
    const vers = this.versions.get(formId) || [];
    return vers.filter((v) => v.organization_id === organizationId);
  }

  async createDraftFromPublished(): Promise<any> {
    throw new Error('Not implemented');
  }

  async getPublicForm(slugOrId: string): Promise<any> {
    for (const f of this.forms.values()) {
      if (f.id === slugOrId || f.key === slugOrId || f.public_slug === slugOrId) {
        const vers = this.versions.get(f.id) || [];
        const pub = vers.find((v) => v.status === 'published');
        if (pub) return { form: f, publishedVersion: pub };
      }
    }
    return null;
  }

  async setFormPublicAccess(): Promise<any> {
    throw new Error('Not implemented');
  }
}

class MockSubmissionRepository implements SubmissionRepository {
  public submissions = new Map<string, FormSubmissionEntity>();
  public detailRows = new Map<string, SubmissionDetailRowEntity[]>();

  async createSubmission(params: {
    organizationId: string;
    formId: string;
    formVersionId: string;
    referenceNumber?: string | null;
    status: string;
    dataJsonb: Record<string, unknown>;
    createdBy?: string | null;
    submittedBy?: string | null;
    detailRows?: Array<{ tabId: string; rowOrder: number; dataJsonb: Record<string, unknown> }>;
  }): Promise<FormSubmissionEntity> {
    const id = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const entity: FormSubmissionEntity = {
      id,
      organization_id: params.organizationId,
      form_id: params.formId,
      form_version_id: params.formVersionId,
      reference_number: params.referenceNumber ?? null,
      status: params.status,
      data_jsonb: params.dataJsonb,
      created_by: params.createdBy ?? null,
      submitted_by: params.submittedBy ?? null,
      created_at: now,
      updated_at: now,
      submitted_at: now,
      completed_at: null,
    };
    this.submissions.set(id, entity);

    if (params.detailRows && params.detailRows.length > 0) {
      const rows: SubmissionDetailRowEntity[] = params.detailRows.map((r, i) => ({
        id: `row_${id}_${i}`,
        organization_id: params.organizationId,
        submission_id: id,
        tab_id: r.tabId,
        row_order: r.rowOrder,
        data_jsonb: r.dataJsonb,
        created_by: params.createdBy ?? null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      }));
      this.detailRows.set(id, rows);
    }

    return entity;
  }

  async getSubmissionById(id: string, organizationId: string): Promise<FormSubmissionEntity | null> {
    const sub = this.submissions.get(id);
    if (!sub || sub.organization_id !== organizationId) return null;
    return sub;
  }

  async getSubmissionDetailRows(
    submissionId: string,
    organizationId: string,
  ): Promise<SubmissionDetailRowEntity[]> {
    const rows = this.detailRows.get(submissionId) ?? [];
    return rows.filter((r) => r.organization_id === organizationId && r.deleted_at === null);
  }

  async listSubmissions(params: SubmissionFilterParams): Promise<PaginatedSubmissionsResult> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

    if (Array.isArray(params.authorizedFormIds) && params.authorizedFormIds.length === 0) {
      return {
        submissions: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
      };
    }

    let list = Array.from(this.submissions.values()).filter(
      (s) => s.organization_id === params.organizationId,
    );

    if (params.formId) {
      list = list.filter((s) => s.form_id === params.formId);
    }

    if (Array.isArray(params.authorizedFormIds) && params.authorizedFormIds.length > 0) {
      const allowed = new Set(params.authorizedFormIds);
      list = list.filter((s) => allowed.has(s.form_id));
    }

    if (params.status) {
      list = list.filter((s) => s.status === params.status);
    }

    if (params.referenceNumber && params.referenceNumber.trim().length > 0) {
      const q = params.referenceNumber.trim().toLowerCase();
      list = list.filter((s) => s.reference_number?.toLowerCase().includes(q));
    }

    if (params.dateFrom) {
      const fromTime = Date.parse(params.dateFrom);
      list = list.filter((s) => Date.parse(s.created_at) >= fromTime);
    }

    if (params.dateTo) {
      const toTime = Date.parse(params.dateTo);
      list = list.filter((s) => Date.parse(s.created_at) <= toTime);
    }

    if (params.createdOrSubmittedBy) {
      list = list.filter(
        (s) =>
          s.created_by === params.createdOrSubmittedBy ||
          s.submitted_by === params.createdOrSubmittedBy,
      );
    }

    const sortField = params.sortBy ?? 'created_at';
    const ascending = params.sortOrder === 'asc';

    list.sort((a, b) => {
      const valA = (a as any)[sortField] ?? '';
      const valB = (b as any)[sortField] ?? '';
      if (valA < valB) return ascending ? -1 : 1;
      if (valA > valB) return ascending ? 1 : -1;
      return a.id.localeCompare(b.id);
    });

    const totalCount = list.length;
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;
    const offset = (page - 1) * pageSize;

    return {
      submissions: list.slice(offset, offset + pageSize),
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  }
}

describe('Authenticated Submissions Service & Repository Suite', () => {
  const tenantA = '11111111-1111-4111-a111-111111111111';
  const tenantB = '22222222-2222-4222-b222-222222222222';

  const adminUser = 'usr_admin_001';
  const managerUser = 'usr_manager_001';
  const employeeUser = 'usr_employee_001';
  const otherEmployeeUser = 'usr_employee_002';
  const disabledUser = 'usr_disabled_001';

  const formEquipmentId = 'form_equipment_inspection_uuid';
  const formIncidentId = 'form_incident_report_uuid';
  const formVersionEquipmentV1 = 'ver_equip_v1';
  const formVersionEquipmentV2 = 'ver_equip_v2';
  const formVersionIncidentV1 = 'ver_incident_v1';

  let membershipRepo: MockMembershipRepository;
  let formRepo: MockFormRepository;
  let submissionRepo: MockSubmissionRepository;
  let service: SubmissionService;

  const equipmentSchemaV1: FormSchemaV1 = {
    schemaVersion: 1,
    form: {
      id: formEquipmentId,
      key: 'equipment_inspection',
      title: 'Equipment Inspection',
      schemaVersion: 1,
    },
    header: {
      columns: 2,
      sections: [
        {
          id: 'sec_1',
          key: 'sec_1',
          title: 'General',
          order: 0,
          fields: [
            {
              id: 'f_equip_name',
              key: 'equipment_name',
              label: 'Equipment Name',
              type: 'text',
              order: 0,
              required: true,
            },
            {
              id: 'f_rating',
              key: 'rating',
              label: 'Condition Rating',
              type: 'number',
              order: 1,
              required: false,
            },
          ],
        },
      ],
    },
    tabs: [
      {
        id: 'tab_parts',
        key: 'parts',
        title: 'Inspected Parts',
        type: 'details',
        order: 0,
        configuration: {
          columns: [
            { id: 'col_1', key: 'part_name', label: 'Part Name', type: 'text', required: true, order: 0 },
            { id: 'col_2', key: 'cost', label: 'Cost', type: 'currency', required: false, order: 1 },
          ],
        },
      },
    ],
    rules: [],
    workflow: null,
    listView: { columns: [] },
    permissions: {
      readAllRoles: ['super_admin', 'business_admin', 'manager'],
      readOwnRoles: ['super_admin', 'business_admin', 'manager', 'employee'],
    },
    settings: {},
  };

  const incidentSchemaRestrictedV1: FormSchemaV1 = {
    schemaVersion: 1,
    form: {
      id: formIncidentId,
      key: 'incident_report',
      title: 'Confidential Incident Report',
      schemaVersion: 1,
    },
    header: {
      columns: 2,
      sections: [
        {
          id: 'sec_inc',
          key: 'sec_inc',
          title: 'Details',
          order: 0,
          fields: [
            { id: 'f_desc', key: 'description', label: 'Description', type: 'textarea', order: 0, required: true },
          ],
        },
      ],
    },
    tabs: [],
    rules: [],
    workflow: null,
    listView: { columns: [] },
    permissions: {
      readAllRoles: ['super_admin', 'business_admin'], // Manager excluded from readAll
      readOwnRoles: ['super_admin', 'business_admin'], // Employee excluded completely
    },
    settings: {},
  };

  beforeEach(() => {
    membershipRepo = new MockMembershipRepository();
    formRepo = new MockFormRepository();
    submissionRepo = new MockSubmissionRepository();
    service = new SubmissionService(formRepo, submissionRepo, membershipRepo);

    // Setup active tenant memberships
    membershipRepo.add(adminUser, tenantA, 'business_admin', 'active');
    membershipRepo.add(managerUser, tenantA, 'manager', 'active');
    membershipRepo.add(employeeUser, tenantA, 'employee', 'active');
    membershipRepo.add(otherEmployeeUser, tenantA, 'employee', 'active');
    membershipRepo.add(disabledUser, tenantA, 'employee', 'disabled');

    // Tenant B memberships
    membershipRepo.add(adminUser, tenantB, 'business_admin', 'active');

    // Setup Form 1: Equipment Inspection
    const formEquip: FormEntity = {
      id: formEquipmentId,
      organization_id: tenantA,
      key: 'equipment_inspection',
      title: 'Equipment Inspection',
      description: 'Routine equipment check',
      status: 'active',
      current_draft_version_id: null,
      current_published_version_id: formVersionEquipmentV2,
      created_by: adminUser,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
      archived_at: null,
    };
    formRepo.forms.set(formEquipmentId, formEquip);

    // Version 1 (historical snapshot)
    const verEquipV1: FormVersionEntity = {
      id: formVersionEquipmentV1,
      organization_id: tenantA,
      form_id: formEquipmentId,
      version_number: 1,
      status: 'archived',
      schema_version: 1,
      schema_jsonb: equipmentSchemaV1,
      change_note: 'Initial release',
      created_by: adminUser,
      created_at: '2026-01-01T00:00:00.000Z',
      published_by: adminUser,
      published_at: '2026-01-01T00:00:00.000Z',
    };

    // Version 2 (latest published)
    const verEquipV2: FormVersionEntity = {
      id: formVersionEquipmentV2,
      organization_id: tenantA,
      form_id: formEquipmentId,
      version_number: 2,
      status: 'published',
      schema_version: 1,
      schema_jsonb: {
        ...equipmentSchemaV1,
        form: { ...equipmentSchemaV1.form, title: 'Equipment Inspection V2' },
      },
      change_note: 'Updated title',
      created_by: adminUser,
      created_at: '2026-01-02T00:00:00.000Z',
      published_by: adminUser,
      published_at: '2026-01-02T00:00:00.000Z',
    };

    formRepo.versions.set(formEquipmentId, [verEquipV1, verEquipV2]);

    // Setup Form 2: Restricted Incident Report
    const formIncident: FormEntity = {
      id: formIncidentId,
      organization_id: tenantA,
      key: 'incident_report',
      title: 'Confidential Incident Report',
      description: null,
      status: 'active',
      current_draft_version_id: null,
      current_published_version_id: formVersionIncidentV1,
      created_by: adminUser,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      archived_at: null,
    };
    formRepo.forms.set(formIncidentId, formIncident);

    const verIncidentV1: FormVersionEntity = {
      id: formVersionIncidentV1,
      organization_id: tenantA,
      form_id: formIncidentId,
      version_number: 1,
      status: 'published',
      schema_version: 1,
      schema_jsonb: incidentSchemaRestrictedV1,
      change_note: 'Initial confidential release',
      created_by: adminUser,
      created_at: '2026-01-01T00:00:00.000Z',
      published_by: adminUser,
      published_at: '2026-01-01T00:00:00.000Z',
    };
    formRepo.versions.set(formIncidentId, [verIncidentV1]);
  });

  it('saves and edits an incomplete draft before submitting it', async () => {
    const draftRepository: SubmissionRepository = {
      createSubmission: submissionRepo.createSubmission.bind(submissionRepo),
      getSubmissionById: submissionRepo.getSubmissionById.bind(submissionRepo),
      getSubmissionDetailRows: submissionRepo.getSubmissionDetailRows.bind(submissionRepo),
      listSubmissions: submissionRepo.listSubmissions.bind(submissionRepo),
      async saveSubmissionDraft(params) {
        if (params.draftId) {
          const draft = await submissionRepo.getSubmissionById(params.draftId, params.organizationId);
          if (!draft || draft.created_by !== adminUser || draft.status !== 'draft') throw new Error('Draft forbidden');
          draft.data_jsonb = params.dataJsonb;
          return draft;
        }
        return submissionRepo.createSubmission({ ...params, status: 'draft', referenceNumber: null,
          createdBy: adminUser, submittedBy: null });
      },
      async createAuthenticatedSubmission(params) {
        const created = await submissionRepo.createSubmission({ ...params, createdBy: adminUser, submittedBy: adminUser });
        if (params.draftId) {
          const draft = await submissionRepo.getSubmissionById(params.draftId, params.organizationId);
          if (draft) draft.status = 'superseded';
        }
        return created;
      },
    };
    const draftService = new SubmissionService(formRepo, draftRepository, membershipRepo);
    const first = await draftService.saveAuthenticatedDraft({ userId: adminUser, organizationId: tenantA,
      formId: formEquipmentId, payload: { fields: {} } });
    expect(first.status).toBe('draft');
    const edited = await draftService.saveAuthenticatedDraft({ userId: adminUser, organizationId: tenantA,
      formId: formEquipmentId, draftId: first.id, payload: { fields: { equipment_name: 'TEST Generator', rating: 4 } } });
    expect(edited.id).toBe(first.id);
    const submitted = await draftService.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA,
      formId: formEquipmentId, draftId: first.id, payload: { fields: { equipment_name: 'TEST Generator', rating: 4 } } });
    expect(submitted.submission.status).not.toBe('draft');
    expect((await submissionRepo.getSubmissionById(first.id, tenantA))?.status).toBe('superseded');
  });

  it('delegates parallel numbered submissions to the atomic repository path', async () => {
    const version = formRepo.versions.get(formEquipmentId)!.find(item => item.status === 'published')!;
    version.schema_jsonb = { ...version.schema_jsonb, layout: { documentHeader: { enabled: true } },
      settings: { ...version.schema_jsonb.settings, referenceNumber: { enabled: true, prefix: 'PR', sequenceLength: 6 } } };
    let sequence = 0;
    const references = new Set<string>();
    const atomicRepository: SubmissionRepository = {
      createSubmission: submissionRepo.createSubmission.bind(submissionRepo),
      getSubmissionById: submissionRepo.getSubmissionById.bind(submissionRepo),
      getSubmissionDetailRows: submissionRepo.getSubmissionDetailRows.bind(submissionRepo),
      listSubmissions: submissionRepo.listSubmissions.bind(submissionRepo),
      async createAuthenticatedSubmission(params) {
        expect(params.documentNumber).toEqual({ prefix: 'PR', digits: 6 });
        const referenceNumber = `PR-2026-${String(++sequence).padStart(6, '0')}`;
        const created = await submissionRepo.createSubmission({ ...params, referenceNumber,
          createdBy: adminUser, submittedBy: adminUser });
        references.add(created.reference_number!);
        return created;
      },
    };
    const numberedService = new SubmissionService(formRepo, atomicRepository, membershipRepo);
    const results = await Promise.all(Array.from({ length: 8 }, () => numberedService.submitAuthenticatedForm({
      userId: adminUser, organizationId: tenantA, formId: formEquipmentId,
      payload: { fields: { equipment_name: 'TEST Generator', rating: 4 } },
    })));
    expect(references.size).toBe(8);
    expect(results.map(result => result.submission.reference_number)).toEqual(
      Array.from({ length: 8 }, (_, index) => `PR-2026-${String(index + 1).padStart(6, '0')}`));
  });

  it('rejects metadata-only receipt submissions before persistence', async () => {
    const version = formRepo.versions.get(formEquipmentId)!.find(item => item.status === 'published')!;
    const schema = structuredClone(version.schema_jsonb);
    schema.header.sections[0].fields.push({ id: 'receipt-field', key: 'receipt', label: 'Receipt', type: 'file',
      order: 3, required: true });
    version.schema_jsonb = schema;
    const before = submissionRepo.submissions.size;
    await expect(service.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA,
      formId: formEquipmentId, payload: { fields: { equipment_name: 'Test', receipt: [{ name: 'fake.pdf',
        type: 'application/pdf', size: 100 }] } } })).rejects.toThrow('FILE_REFERENCE_INVALID');
    expect(submissionRepo.submissions.size).toBe(before);
  });

  describe('Authentication and Tenant Scoping', () => {
    it('rejects unauthenticated requests or non-members', async () => {
      await expect(
        service.listAuthenticatedSubmissions({
          userId: 'unknown_stranger',
          organizationId: tenantA,
        }),
      ).rejects.toThrow(/not an active member/i);

      await expect(
        service.getAuthenticatedSubmissionDetail({
          userId: 'unknown_stranger',
          organizationId: tenantA,
          submissionId: 'sub_any',
        }),
      ).rejects.toThrow(/not an active member/i);
    });

    it('rejects disabled/inactive members fail-closed', async () => {
      await expect(
        service.listAuthenticatedSubmissions({
          userId: disabledUser,
          organizationId: tenantA,
        }),
      ).rejects.toThrow(/not an active member/i);
    });

    it('prevents cross-tenant access to submissions', async () => {
      // Create a submission in Tenant A
      const subA = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-EQ-001',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Excavator 1' } },
        createdBy: employeeUser,
        submittedBy: employeeUser,
      });

      // Admin of Tenant B attempts to fetch submission in Tenant B context
      await expect(
        service.getAuthenticatedSubmissionDetail({
          userId: adminUser,
          organizationId: tenantB,
          submissionId: subA.id,
        }),
      ).rejects.toThrow(/not found or inaccessible/i);
    });

    it('throws if membership repository was not supplied to service', async () => {
      const publicOnlyService = new SubmissionService(formRepo, submissionRepo);
      await expect(
        publicOnlyService.listAuthenticatedSubmissions({
          userId: adminUser,
          organizationId: tenantA,
        }),
      ).rejects.toThrow(/Membership repository is required/i);
    });
  });

  describe('Form Permissions and Ownership Scoping', () => {
    let subEmployee1: FormSubmissionEntity;
    let subEmployee2: FormSubmissionEntity;
    let subAnonymous: FormSubmissionEntity;

    beforeEach(async () => {
      // Submission by Employee 1
      subEmployee1 = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-001',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Drill Press' } },
        createdBy: employeeUser,
        submittedBy: employeeUser,
        detailRows: [
          { tabId: 'tab_parts', rowOrder: 0, dataJsonb: { part_name: 'Motor', cost: 150 } },
          { tabId: 'tab_parts', rowOrder: 1, dataJsonb: { part_name: 'Belt', cost: 30 } },
        ],
      });

      // Submission by Employee 2
      subEmployee2 = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-002',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Bulldozer 5' } },
        createdBy: otherEmployeeUser,
        submittedBy: otherEmployeeUser,
      });

      // Public anonymous submission (createdBy = null, submittedBy = null)
      subAnonymous = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-ANON-001',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Crane 9' } },
        createdBy: null,
        submittedBy: null,
      });
    });

    it('allows business_admin and manager to read all submissions including anonymous ones', async () => {
      const adminList = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(adminList.totalCount).toBe(3);

      const managerList = await service.listAuthenticatedSubmissions({
        userId: managerUser,
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(managerList.totalCount).toBe(3);

      // Detail retrieval of anonymous submission succeeds for manager
      const detailAnon = await service.getAuthenticatedSubmissionDetail({
        userId: managerUser,
        organizationId: tenantA,
        submissionId: subAnonymous.id,
      });
      expect(detailAnon.submission.id).toBe(subAnonymous.id);
      expect(detailAnon.submission.created_by).toBeNull();
    });

    it('restricts employee to own submissions and filters out other employees submissions', async () => {
      const empList = await service.listAuthenticatedSubmissions({
        userId: employeeUser,
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(empList.totalCount).toBe(1);
      expect(empList.submissions[0].id).toBe(subEmployee1.id);

      // Employee 1 can read own submission detail
      const detailOwn = await service.getAuthenticatedSubmissionDetail({
        userId: employeeUser,
        organizationId: tenantA,
        submissionId: subEmployee1.id,
      });
      expect(detailOwn.submission.id).toBe(subEmployee1.id);

      // Employee 1 CANNOT read Employee 2's submission detail
      await expect(
        service.getAuthenticatedSubmissionDetail({
          userId: employeeUser,
          organizationId: tenantA,
          submissionId: subEmployee2.id,
        }),
      ).rejects.toThrow(/not authorized to view submissions submitted by other users/i);
    });

    it('CRITICAL: prevents employee with read_own permission from accessing anonymous submissions', async () => {
      // Anonymous submission has created_by: null and submitted_by: null
      await expect(
        service.getAuthenticatedSubmissionDetail({
          userId: employeeUser,
          organizationId: tenantA,
          submissionId: subAnonymous.id,
        }),
      ).rejects.toThrow(/not authorized to view submissions submitted by other users/i);
    });

    it('rejects access if user role is excluded from form permissions', async () => {
      // Create a submission under the confidential incident form
      const subIncident = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formIncidentId,
        formVersionId: formVersionIncidentV1,
        referenceNumber: 'INC-001',
        status: 'submitted',
        dataJsonb: { fields: { description: 'Confidential leak' } },
        createdBy: adminUser,
        submittedBy: adminUser,
      });

      // Employee has no read permission on Incident Report
      await expect(
        service.listAuthenticatedSubmissions({
          userId: employeeUser,
          organizationId: tenantA,
          formId: formIncidentId,
        }),
      ).rejects.toThrow(/not permitted to view submissions/i);

      await expect(
        service.getAuthenticatedSubmissionDetail({
          userId: employeeUser,
          organizationId: tenantA,
          submissionId: subIncident.id,
        }),
      ).rejects.toThrow(/not permitted to view this submission/i);

      // Manager is also excluded by incident permissions
      await expect(
        service.listAuthenticatedSubmissions({
          userId: managerUser,
          organizationId: tenantA,
          formId: formIncidentId,
        }),
      ).rejects.toThrow(/not permitted to view submissions/i);
    });
  });

  describe('Historical Snapshot and Detail Row Formatting', () => {
    it('retrieves the exact historical form version snapshot tied to submission', async () => {
      const sub = await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1, // Tied to historical V1, even though V2 is published
        referenceNumber: 'REF-HIST-001',
        status: 'submitted',
        dataJsonb: {
          fields: { equipment_name: 'Lathe A', rating: 4 },
          notes: [{ text: 'Checked oil level' }],
          documents: [],
        },
        createdBy: adminUser,
        submittedBy: adminUser,
        detailRows: [
          { tabId: 'tab_parts', rowOrder: 0, dataJsonb: { part_name: 'Chuck', cost: 80 } },
          { tabId: 'tab_parts', rowOrder: 1, dataJsonb: { part_name: 'Spindle', cost: 220 } },
        ],
      });

      const detail = await service.getAuthenticatedSubmissionDetail({
        userId: adminUser,
        organizationId: tenantA,
        submissionId: sub.id,
      });

      // Verify historical version is returned
      expect(detail.formVersion.id).toBe(formVersionEquipmentV1);
      expect(detail.formVersion.version_number).toBe(1);
      expect(detail.form.title).toBe('Equipment Inspection');

      // Verify detail rows are returned and correctly grouped for FormRenderer
      expect(detail.detailRows.length).toBe(2);
      expect(detail.rendererValue.fields.equipment_name).toBe('Lathe A');
      expect(detail.rendererValue.fields.rating).toBe(4);
      expect(detail.rendererValue.details['tab_parts']).toHaveLength(2);
      expect(detail.rendererValue.details['tab_parts'][0].values.part_name).toBe('Chuck');
      expect(detail.rendererValue.details['tab_parts'][1].values.cost).toBe(220);
      expect(detail.rendererValue.notes).toHaveLength(1);
    });
  });

  describe('Tenant-Wide Cross-Form Submissions Listing', () => {
    beforeEach(async () => {
      // 2 equipment inspection submissions
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-EQ-10',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Truck 1' } },
        createdBy: employeeUser,
        submittedBy: employeeUser,
      });
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV1,
        referenceNumber: 'REF-EQ-20',
        status: 'approved',
        dataJsonb: { fields: { equipment_name: 'Truck 2' } },
        createdBy: otherEmployeeUser,
        submittedBy: otherEmployeeUser,
      });

      // 1 incident report submission
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formIncidentId,
        formVersionId: formVersionIncidentV1,
        referenceNumber: 'REF-INC-10',
        status: 'draft',
        dataJsonb: { fields: { description: 'Minor scratch' } },
        createdBy: adminUser,
        submittedBy: adminUser,
      });
    });

    it('business_admin sees all submissions across all forms in the tenant', async () => {
      const res = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
      });
      expect(res.totalCount).toBe(3);
    });

    it('manager sees only submissions from forms they have read permission on', async () => {
      // Manager has readAll on Equipment, but NO permission on Incident
      const res = await service.listAuthenticatedSubmissions({
        userId: managerUser,
        organizationId: tenantA,
      });
      expect(res.totalCount).toBe(2);
      expect(res.submissions.every((s) => s.form_id === formEquipmentId)).toBe(true);
    });

    it('employee cross-form listing only returns their own submissions from permitted forms', async () => {
      const res = await service.listAuthenticatedSubmissions({
        userId: employeeUser,
        organizationId: tenantA,
      });
      expect(res.totalCount).toBe(1);
      expect(res.submissions[0].reference_number).toBe('REF-EQ-10');
      expect(res.submissions[0].created_by).toBe(employeeUser);
    });
  });

  describe('Filtering, Pagination, and Sorting', () => {
    beforeEach(async () => {
      const statuses = ['submitted', 'approved', 'rejected', 'submitted'];
      for (let i = 1; i <= 15; i++) {
        await submissionRepo.createSubmission({
          organizationId: tenantA,
          formId: formEquipmentId,
          formVersionId: formVersionEquipmentV1,
          referenceNumber: `REF-SRCH-${String(i).padStart(3, '0')}`,
          status: statuses[i % statuses.length],
          dataJsonb: { fields: { equipment_name: `Generator ${i}` } },
          createdBy: adminUser,
          submittedBy: adminUser,
        });
      }
    });

    it('paginates results accurately with page and pageSize', async () => {
      const page1 = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        page: 1,
        pageSize: 5,
      });
      expect(page1.submissions.length).toBe(5);
      expect(page1.totalCount).toBe(15);
      expect(page1.page).toBe(1);
      expect(page1.totalPages).toBe(3);

      const page3 = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        page: 3,
        pageSize: 5,
      });
      expect(page3.submissions.length).toBe(5);
      expect(page3.page).toBe(3);
    });

    it('filters by status', async () => {
      const res = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        status: 'approved',
      });
      expect(res.submissions.every((s) => s.status === 'approved')).toBe(true);
    });

    it('filters by referenceNumber partial match', async () => {
      const res = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        referenceNumber: '007',
      });
      expect(res.totalCount).toBe(1);
      expect(res.submissions[0].reference_number).toBe('REF-SRCH-007');
    });

    it('sorts by reference_number ascending and descending', async () => {
      const asc = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        sortBy: 'reference_number',
        sortOrder: 'asc',
        pageSize: 15,
      });
      expect(asc.submissions[0].reference_number).toBe('REF-SRCH-001');

      const desc = await service.listAuthenticatedSubmissions({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        sortBy: 'reference_number',
        sortOrder: 'desc',
        pageSize: 15,
      });
      expect(desc.submissions[0].reference_number).toBe('REF-SRCH-015');
    });
  });

  it('recomputes decimal grid rows and totals before persistence and rejects invalid rows', async () => {
    const version = formRepo.versions.get(formEquipmentId)!.find(v => v.id === formVersionEquipmentV2)!;
    formRepo.forms.get(formEquipmentId)!.is_public = true;
    const schema = structuredClone(equipmentSchemaV1);
    const policy = { id: 'test-only', scale: 2, significantDigits: 40, rounding: 'half-even' as const, roundingStage: 'result' as const };
    schema.header.sections[0].fields.push({ id: 'f_sum', key: 'sum', label: 'Sum', type: 'calculated', order: 2, calculationConfig: { operation: 'sum', source: 'parts.amount', execution: { version: 2, language: 'expression', policy } } });
    const tab = schema.tabs[0]; if (tab.type !== 'details') throw Error();
    tab.configuration.columns.push({ id: 'col_amount', key: 'amount', label: 'Amount', type: 'calculated', order: 2, required: true, calculationConfig: { operation: 'custom', formula: 'row.cost * 3', execution: { version: 2, language: 'expression', policy } } });
    version.schema_jsonb = schema;
    const result = await service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', sum: '999' }, details: { parts: [{ id: 'r1', values: { part_name: 'A', cost: '0.10', amount: '999' } }, { id: 'r2', values: { part_name: 'B', cost: '0.20' } }] } });
    const stored = await submissionRepo.getSubmissionById(result.submissionId, tenantA);
    expect((stored!.data_jsonb.fields as Record<string, unknown>).sum).toBe('0.90');
    expect((await submissionRepo.getSubmissionDetailRows(result.submissionId, tenantA)).map(row => row.data_jsonb.amount)).toEqual(['0.30', '0.60']);
    const count = submissionRepo.submissions.size;
    await expect(service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic' }, details: { parts: [{ id: 'r1', values: { part_name: 'A' } }] } })).rejects.toThrow('Missing value');
    expect(submissionRepo.submissions.size).toBe(count);
  });

  it('stores authoritative reusable formula provenance and blocks revoked versions', async () => {
    const schema = structuredClone(equipmentSchemaV1);
    const policy = { id: 'approved-sample', scale: 2, significantDigits: 40, rounding: 'half-even' as const, roundingStage: 'result' as const };
    const base = { id: 'formula-version-1', formulaId: 'formula-1', version: 1, engineVersion: 'expression-v2' as const,
      expression: 'amount * rate / 100', parameters: [{ key: 'amount', type: 'decimal' as const, required: true }, { key: 'rate', type: 'decimal' as const, required: true }],
      output: { type: 'decimal' as const, policy, roundingScope: 'form-result' as const }, dependencies: [] };
    const snapshot = { ...base, contentHash: hashFormulaSnapshot(base) };
    schema.formulaPins = [{ rootVersionId: base.id, versions: [snapshot] }];
    schema.header.sections[0].fields.push({ id: 'f_vat', key: 'vat', label: 'VAT', type: 'calculated', order: 2,
      calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable', formulaVersionId: base.id,
        inputs: { amount: { kind: 'reference', ref: 'fields.rating' }, rate: { kind: 'constant', value: '7.5' } }, policy } } });
    formRepo.versions.get(formEquipmentId)!.find(v => v.id === formVersionEquipmentV2)!.schema_jsonb = schema;
    formRepo.forms.get(formEquipmentId)!.is_public = true;
    let revoked = false;
    const formulaRepo = { getVersion: async (organizationId: string, versionId: string) => organizationId === tenantA && versionId === base.id
      ? { id: base.id, formula_id: base.formulaId, version_number: 1, status: 'published', revoked_at: revoked ? 'now' : null, snapshot_jsonb: snapshot }
      : null } as FormulaRepository;
    const guarded = new SubmissionService(formRepo, submissionRepo, membershipRepo, undefined, undefined, formulaRepo);
    const result = await guarded.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '0.10', vat: '999' } });
    const stored = await submissionRepo.getSubmissionById(result.submissionId, tenantA);
    expect((stored!.data_jsonb.fields as Record<string, unknown>).vat).toBe('0.01');
    expect(stored!.data_jsonb.formulaProvenance).toEqual([{ path: 'fields.vat', formulaVersionId: base.id,
      engineVersion: 'expression-v2', contentHash: snapshot.contentHash, inputValues: { amount: '0.10', rate: '7.5' }, result: '0.01' }]);
    revoked = true;
    await expect(guarded.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '0.10' } })).rejects.toThrow('FORMULA_UNAVAILABLE');
    expect(submissionRepo.submissions.size).toBe(1);
  });

  it.each(['javascript', 'typescript'] as const)('recomputes a %s code field before submission persistence', async language => {
    const schema = structuredClone(equipmentSchemaV1);
    const policy = { id: 'code-test', scale: 2, significantDigits: 40, rounding: 'half-even' as const, roundingStage: 'result' as const };
    const code = language === 'typescript'
      ? 'function calculate(input: { amount: string }): string { return new Decimal(input.amount).times("2").toString(); }'
      : 'function calculate(input) { return new Decimal(input.amount).times("2").toString(); }';
    const base = { id: `code-${language}`, formulaId: `formula-${language}`, version: 1, engineVersion: 'quickjs-v1' as const,
      expression: '', code, codeLanguage: language, compiledCode: compileCustomCode(code, language),
      parameters: [{ key: 'amount', type: 'decimal' as const, required: true }], output: { type: 'decimal' as const, policy, roundingScope: 'form-result' as const }, dependencies: [] };
    const snapshot = { ...base, contentHash: hashFormulaSnapshot(base) };
    schema.formulaPins = [{ rootVersionId: base.id, versions: [snapshot] }];
    schema.header.sections[0].fields.push({ id: 'f_code_total', key: 'code_total', label: 'Code total', type: 'calculated', order: 2,
      calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable', formulaVersionId: base.id,
        inputs: { amount: { kind: 'reference', ref: 'fields.rating' } }, policy } } });
    formRepo.versions.get(formEquipmentId)!.find(v => v.id === formVersionEquipmentV2)!.schema_jsonb = schema;
    const formulaRepo = { getVersion: async (organizationId: string, versionId: string) => organizationId === tenantA && versionId === base.id
      ? { id: base.id, formula_id: base.formulaId, version_number: 1, status: 'published', revoked_at: null, snapshot_jsonb: snapshot } : null } as FormulaRepository;
    const guarded = new SubmissionService(formRepo, submissionRepo, membershipRepo, undefined, undefined, formulaRepo);
    const result = await guarded.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA, formId: formEquipmentId,
      payload: { fields: { equipment_name: 'Synthetic', rating: '0.15', code_total: '999' } } });
    const stored = await submissionRepo.getSubmissionById(result.submission.id, tenantA);
    expect((stored!.data_jsonb.fields as Record<string, unknown>).code_total).toBe('0.30');
  });

  it('blocks submission when a pinned script fails', async () => {
    const schema = structuredClone(equipmentSchemaV1);
    const policy = { id: 'code-test', scale: 2, significantDigits: 40, rounding: 'half-even' as const, roundingStage: 'result' as const };
    const code = 'function calculate() { throw new Error("Script failed"); }';
    const base = { id: 'code-fail', formulaId: 'formula-fail', version: 1, engineVersion: 'quickjs-v1' as const,
      expression: '', code, codeLanguage: 'javascript' as const, compiledCode: compileCustomCode(code, 'javascript'),
      parameters: [], output: { type: 'decimal' as const, policy, roundingScope: 'form-result' as const }, dependencies: [] };
    const snapshot = { ...base, contentHash: hashFormulaSnapshot(base) };
    schema.formulaPins = [{ rootVersionId: base.id, versions: [snapshot] }];
    schema.header.sections[0].fields.push({ id: 'f_code_total', key: 'code_total', label: 'Code total', type: 'calculated', order: 2,
      calculationConfig: { operation: 'custom', execution: { version: 2, language: 'reusable', formulaVersionId: base.id, inputs: {}, policy } } });
    formRepo.versions.get(formEquipmentId)!.find(v => v.id === formVersionEquipmentV2)!.schema_jsonb = schema;
    const formulaRepo = { getVersion: async () => ({ id: base.id, formula_id: base.formulaId, version_number: 1, status: 'published', revoked_at: null, snapshot_jsonb: snapshot }) } as unknown as FormulaRepository;
    const guarded = new SubmissionService(formRepo, submissionRepo, membershipRepo, undefined, undefined, formulaRepo);
    const before = submissionRepo.submissions.size;
    await expect(guarded.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA, formId: formEquipmentId,
      payload: { fields: { equipment_name: 'Synthetic', rating: '1' } } })).rejects.toThrow(/Script failed/);
    expect(submissionRepo.submissions.size).toBe(before);
  });

  describe('V-02 authoritative conditional validation', () => {
    function installConditionalSchema() {
      const schema = structuredClone(equipmentSchemaV1);
      schema.header.sections[0].fields.push(
        { id: 'f_doubled', key: 'doubled', label: 'Doubled', type: 'calculated', order: 2, calculationConfig: { operation: 'custom', formula: 'rating * 2', execution: { version: 2, language: 'expression', policy: { id: 'regression-only', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } } } },
        { id: 'f_note', key: 'note', label: 'Review note', type: 'text', order: 3 },
      );
      schema.rules = [{ id: 'require_note', key: 'require_note', name: 'Require note', conditions: [{ fieldId: 'f_doubled', operator: 'greaterThan', value: 10 }], actions: [{ targetFieldId: 'f_note', action: 'require' }] }];
      formRepo.versions.get(formEquipmentId)!.find(v => v.id === formVersionEquipmentV2)!.schema_jsonb = schema;
      formRepo.forms.get(formEquipmentId)!.is_public = true;
      return schema;
    }
    it('rejects a missing required note using recomputed totals, ignoring tampered key/ID results', async () => {
      installConditionalSchema();
      const count = submissionRepo.submissions.size;
      await expect(service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '10', doubled: '0', f_doubled: '0' } })).rejects.toThrow('"Review note" is required');
      expect(submissionRepo.submissions.size).toBe(count);
    });
    it('persists authoritative results only after the conditional requirement is satisfied', async () => {
      installConditionalSchema();
      const result = await service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '10', doubled: '0', note: 'Reviewed' } });
      const stored = await submissionRepo.getSubmissionById(result.submissionId, tenantA);
      expect(stored!.data_jsonb.fields).toMatchObject({ doubled: '20.00', note: 'Reviewed' });
    });
    it('does not let a forged high result spuriously require a note', async () => {
      installConditionalSchema();
      const result = await service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '2', doubled: '999' } });
      const stored = await submissionRepo.getSubmissionById(result.submissionId, tenantA);
      expect(stored!.data_jsonb.fields).toMatchObject({ doubled: '4.00' });
    });
    it('respects hiding a statically required field using authoritative calculated values', async () => {
      const schema = installConditionalSchema();
      schema.header.sections[0].fields.find(f => f.key === 'note')!.required = true;
      schema.rules[0].actions = [{ targetFieldId: 'f_note', action: 'hide' }];
      await expect(service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '10', doubled: '0' } })).resolves.toHaveProperty('submissionId');
    });
    it('rejects failed calculations and invalid input types without creating records', async () => {
      const schema = installConditionalSchema();
      const total = schema.header.sections[0].fields.find(f => f.type === 'calculated')!;
      if (total.type !== 'calculated') throw Error();
      total.calculationConfig.formula = 'rating / 0';
      const count = submissionRepo.submissions.size;
      await expect(service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: '10', doubled: '0', note: 'Reviewed' } })).rejects.toThrow('Division by zero');
      await expect(service.submitPublicForm('equipment_inspection', { fields: { equipment_name: 'Synthetic', rating: true, note: 'Reviewed' } })).rejects.toThrow('valid number');
      expect(submissionRepo.submissions.size).toBe(count);
    });
    it('enforces authoritative requirements on authenticated submission and historical resubmission', async () => {
      installConditionalSchema();
      const fields = { equipment_name: 'Synthetic', rating: '10', doubled: '0' };
      const count = submissionRepo.submissions.size;
      await expect(service.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA, formId: formEquipmentId, payload: { fields } })).rejects.toThrow('"Review note" is required');
      expect(submissionRepo.submissions.size).toBe(count);
      const created = await service.submitAuthenticatedForm({ userId: adminUser, organizationId: tenantA, formId: formEquipmentId, payload: { fields: { ...fields, rating: '2' } } });
      const returned = submissionRepo.submissions.get(created.submission.id)!;
      returned.status = 'returned';
      const previousData = structuredClone(returned.data_jsonb);
      await expect(service.resubmitSubmission({ userId: adminUser, organizationId: tenantA, submissionId: returned.id, payload: { fields } })).rejects.toThrow('"Review note" is required');
      expect(returned.status).toBe('returned');
      expect(returned.data_jsonb).toEqual(previousData);
      expect(submissionRepo.submissions.size).toBe(count + 1);
    });
  });

  describe('Dropdown canonical validation and server-side calculated field enforcement', () => {
    it('accepts canonical option key and rejects mutable display label on submission', () => {
      const dropdownOptions = {
        options: [
          { key: 'office_supplies', value: 'office_supplies', label: 'Office Supplies' },
          { key: 'computers', value: 'computers', label: 'Computers & Hardware' },
        ],
      };

      // Submitting canonical key succeeds
      const validKeyErr = (service as any).validateFieldValue(
        'Category',
        'dropdown',
        'office_supplies',
        { options: dropdownOptions }
      );
      expect(validKeyErr).toBeNull();

      // Submitting display label fails
      const labelErr = (service as any).validateFieldValue(
        'Category',
        'dropdown',
        'Office Supplies',
        { options: dropdownOptions }
      );
      expect(labelErr).toBe('"Category" contains an invalid option.');

      // Submitting arbitrary invalid string fails
      const unknownErr = (service as any).validateFieldValue(
        'Category',
        'dropdown',
        'random_garbage',
        { options: dropdownOptions }
      );
      expect(unknownErr).toBe('"Category" contains an invalid option.');
    });

    it('accepts legacy options having only value and label via compatibility path', () => {
      const legacyDropdownOptions = {
        options: [
          { value: 'legacy_val_1', label: 'Legacy Option 1' },
          { value: 'legacy_val_2', label: 'Legacy Option 2' },
        ],
      };

      // Submitting legacy value succeeds
      const validValErr = (service as any).validateFieldValue(
        'Category',
        'dropdown',
        'legacy_val_1',
        { options: legacyDropdownOptions }
      );
      expect(validValErr).toBeNull();

      // Submitting label still fails because value exists
      const labelErr = (service as any).validateFieldValue(
        'Category',
        'dropdown',
        'Legacy Option 1',
        { options: legacyDropdownOptions }
      );
      expect(labelErr).toBe('"Category" contains an invalid option.');
    });

    it('recalculates formulas strictly on the server, overriding client-submitted calculated values', async () => {
      const formKey = 'loan_calculator_test';
      const calcFormId = 'form_loan_calc_id';

      const loanSchema: FormSchemaV1 = {
        schemaVersion: 1,
        form: {
          id: calcFormId,
          key: formKey,
          title: 'Loan Calculator Form',
          schemaVersion: 1,
        },
        header: {
          columns: 2,
          sections: [
            {
              id: 'sec_loan',
              key: 'sec_loan',
              title: 'Loan Information',
              order: 0,
              fields: [
                { id: 'f_p', key: 'principal_amount', label: 'Principal', type: 'currency', order: 0 },
                { id: 'f_r', key: 'interest_rate', label: 'Rate', type: 'number', order: 1 },
                { id: 'f_t', key: 'tenor_days', label: 'Tenor Days', type: 'number', order: 2 },
                {
                  id: 'f_interest',
                  key: 'interest_payable',
                  label: 'Interest Payable',
                  type: 'calculated',
                  order: 3,
                  calculationConfig: {
                    operation: 'custom',
                    formula: '(principal_amount * interest_rate * tenor_days) / 36500',
                    precision: 2,
                  },
                },
              ],
            },
          ],
        },
        tabs: [],
        rules: [],
        workflow: null,
        listView: { columns: [] },
        permissions: {},
        settings: {},
      };

      const publishedVer: FormVersionEntity = {
        id: 'ver_loan_1',
        form_id: calcFormId,
        organization_id: tenantA,
        version_number: 1,
        status: 'published',
        schema_version: 1,
        schema_jsonb: loanSchema,
        change_note: 'Initial publish',
        created_by: adminUser,
        published_at: new Date().toISOString(),
        published_by: adminUser,
        created_at: new Date().toISOString(),
      };

      const loanForm: FormEntity = {
        id: calcFormId,
        organization_id: tenantA,
        key: formKey,
        title: 'Loan Calculator Form',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: formKey,
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: 'ver_loan_1',
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      formRepo.forms.set(calcFormId, loanForm);
      formRepo.versions.set(calcFormId, [publishedVer]);

      // Client attempts to tamper with interest_payable by sending $0.00
      const submitRes = await service.submitPublicForm(formKey, {
        fields: {
          principal_amount: 1000000,
          interest_rate: 18,
          tenor_days: 60,
          interest_payable: 0, // Tampered client value!
        },
      });

      expect(submitRes.submissionId).toBeDefined();

      // Retrieve persisted submission from repo
      const persisted = await submissionRepo.getSubmissionById(submitRes.submissionId, tenantA);
      expect(persisted).toBeDefined();

      // Server-side recalculation must override tampered value:
      // (1000000 * 18 * 60) / 36500 with precision 2 = 29589.04
      expect((persisted?.data_jsonb.fields as any)['interest_payable']).toBe(29589.04);
    });

    it('rejects division by zero before persisting a submission', async () => {
      const formKey = 'div_zero_test';
      const divFormId = 'form_div_zero_id';

      const divSchema: FormSchemaV1 = {
        schemaVersion: 1,
        form: { id: divFormId, key: formKey, title: 'Div Zero Form', schemaVersion: 1 },
        header: {
          columns: 2,
          sections: [
            {
              id: 'sec_div',
              key: 'sec_div',
              title: 'Div Info',
              order: 0,
              fields: [
                { id: 'f_n', key: 'numerator', label: 'Numerator', type: 'number', order: 0 },
                { id: 'f_d', key: 'denominator', label: 'Denominator', type: 'number', order: 1 },
                {
                  id: 'f_res',
                  key: 'ratio',
                  label: 'Ratio',
                  type: 'calculated',
                  order: 2,
                  calculationConfig: {
                    operation: 'custom',
                    formula: 'numerator / denominator',
                  },
                },
              ],
            },
          ],
        },
        tabs: [],
        rules: [],
        workflow: null,
        listView: { columns: [] },
        permissions: {},
        settings: {},
      };

      const publishedVer: FormVersionEntity = {
        id: 'ver_div_1',
        form_id: divFormId,
        organization_id: tenantA,
        version_number: 1,
        status: 'published',
        schema_version: 1,
        schema_jsonb: divSchema,
        change_note: 'Initial publish',
        created_by: adminUser,
        published_at: new Date().toISOString(),
        published_by: adminUser,
        created_at: new Date().toISOString(),
      };

      const divForm: FormEntity = {
        id: divFormId,
        organization_id: tenantA,
        key: formKey,
        title: 'Div Zero Form',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: formKey,
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: 'ver_div_1',
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      formRepo.forms.set(divFormId, divForm);
      formRepo.versions.set(divFormId, [publishedVer]);

      // Submit with denominator 0
      const before = submissionRepo.submissions.size;
      await expect(service.submitPublicForm(formKey, {
        fields: {
          numerator: 100,
          denominator: 0,
        },
      })).rejects.toThrow('Division by zero');
      expect(submissionRepo.submissions.size).toBe(before);
    });
  });

  describe('Phase 9 Stage 4 — Atomic Public Submission, Audit Coverage & Rollback', () => {
    function buildAtomicPublicRepo(options?: {
      failOn?: 'submission_audit' | 'workflow_audit' | null;
      inactiveOrgIds?: Set<string>;
      simulateAsyncCommit?: boolean;
    }) {
      const atomicAuditLogs: RecordAuditEventInput[] = [];
      const approvalInstances: Array<{
        id: string;
        organization_id: string;
        submission_id: string;
        form_version_id: string;
        workflow_id: string | null;
      }> = [];
      const approvalStages: Array<{
        id: string;
        organization_id: string;
        approval_instance_id: string;
        step_id: string;
        stage_name: string;
      }> = [];
      // Simulates DB row lock on (organization_id, form_id, idempotency_key) during concurrent RPCs
      const inFlightLocks = new Map<string, Promise<void>>();
      const committedByKey = new Map<string, FormSubmissionEntity>();
      let failOnce = options?.failOn ?? null;

      const repo: SubmissionRepository = {
        createSubmission: submissionRepo.createSubmission.bind(submissionRepo),
        getSubmissionById: submissionRepo.getSubmissionById.bind(submissionRepo),
        getSubmissionDetailRows: submissionRepo.getSubmissionDetailRows.bind(submissionRepo),
        listSubmissions: submissionRepo.listSubmissions.bind(submissionRepo),
        async createPublicSubmission(params) {
          const form = formRepo.forms.get(params.formId);
          if (!form || form.archived_at || form.status !== 'active' || form.is_public !== true) {
            throw new Error('FORM_NOT_FOUND: Form not found or unavailable.');
          }
          if (options?.inactiveOrgIds?.has(form.organization_id)) {
            throw new Error('ORGANIZATION_INACTIVE: Target organization not found or unavailable.');
          }
          const vers = formRepo.versions.get(form.id) ?? [];
          const ver = vers.find(
            (v) =>
              v.id === params.formVersionId &&
              v.form_id === form.id &&
              v.organization_id === form.organization_id &&
              v.status === 'published' &&
              form.current_published_version_id === v.id,
          );
          if (!ver) {
            throw new Error('INVALID_FORM_VERSION: Active published form version not found for public submission.');
          }

          const scopeKey = params.idempotencyKey
            ? `${form.organization_id}:${form.id}:${params.idempotencyKey}`
            : null;

          // Wait if a concurrent request is currently holding the index lock on this key
          while (scopeKey && inFlightLocks.has(scopeKey)) {
            await inFlightLocks.get(scopeKey);
          }

          if (scopeKey && committedByKey.has(scopeKey)) {
            return committedByKey.get(scopeKey)!;
          }

          let releaseLock!: () => void;
          if (scopeKey) {
            inFlightLocks.set(
              scopeKey,
              new Promise<void>((resolve) => {
                releaseLock = resolve;
              }),
            );
          }

          // Snapshot state to model true PostgreSQL transaction rollback
          const subSnapshot = new Map(submissionRepo.submissions);
          const detailSnapshot = new Map(submissionRepo.detailRows);
          const approvalInstLen = approvalInstances.length;
          const approvalStageLen = approvalStages.length;
          const auditLen = atomicAuditLogs.length;

          try {
            if (options?.simulateAsyncCommit) {
              await new Promise((resolve) => setTimeout(resolve, 10));
            }

            const sub = await submissionRepo.createSubmission({
              organizationId: form.organization_id,
              formId: form.id,
              formVersionId: ver.id,
              referenceNumber: params.referenceNumber ?? null,
              status: params.status,
              dataJsonb: params.dataJsonb,
              createdBy: null,
              submittedBy: null,
              detailRows: params.detailRows,
            });
            sub.idempotency_key = params.idempotencyKey ?? null;

            let approvalId: string | null = null;
            let stageId: string | null = null;
            if (params.workflowStart) {
              approvalId = `inst_atomic_${approvalInstances.length + 1}`;
              stageId = `stage_atomic_${approvalStages.length + 1}`;
              approvalInstances.push({
                id: approvalId,
                organization_id: form.organization_id,
                submission_id: sub.id,
                form_version_id: ver.id,
                workflow_id: params.workflowStart.workflowId,
              });
              approvalStages.push({
                id: stageId,
                organization_id: form.organization_id,
                approval_instance_id: approvalId,
                step_id: params.workflowStart.stepId,
                stage_name: params.workflowStart.stageName,
              });
            }

            if (failOnce === 'submission_audit') {
              failOnce = null;
              throw new Error('AUDIT_LOG_ERROR: Failed during submission.public_submitted');
            }

            atomicAuditLogs.push({
              organization_id: form.organization_id,
              actor_id: null,
              actor_kind: 'public_anonymous',
              event_type: 'submission.public_submitted',
              entity_type: 'form_submission',
              entity_id: sub.id,
              action: 'submit_public_form',
              metadata: {
                form_id: form.id,
                form_version_id: ver.id,
                status: sub.status,
                has_reference_number: Boolean(
                  params.referenceNumber && params.referenceNumber.trim().length > 0,
                ),
                detail_row_count: params.detailRows?.length ?? 0,
                approval_instance_id: approvalId,
              },
            });

            if (params.workflowStart && approvalId && stageId) {
              if (failOnce === 'workflow_audit') {
                failOnce = null;
                throw new Error('AUDIT_LOG_ERROR: Failed during workflow.started');
              }

              atomicAuditLogs.push({
                organization_id: form.organization_id,
                actor_id: null,
                actor_kind: 'public_anonymous',
                event_type: 'workflow.started',
                entity_type: 'approval_instance',
                entity_id: approvalId,
                action: 'start_workflow',
                metadata: {
                  submission_id: sub.id,
                  form_id: form.id,
                  form_version_id: ver.id,
                  workflow_id: params.workflowStart.workflowId,
                  cycle_number: 1,
                  stage_instance_id: stageId,
                  step_id: params.workflowStart.stepId,
                  stage_name: params.workflowStart.stageName,
                  assignee_index: params.workflowStart.assigneeIndex,
                  assigned_approver_id: params.workflowStart.assignedApproverId,
                  assigned_role_key: params.workflowStart.assignedRoleKey,
                },
              });
            }

            if (scopeKey) {
              committedByKey.set(scopeKey, sub);
            }
            return sub;
          } catch (err) {
            submissionRepo.submissions = subSnapshot;
            submissionRepo.detailRows = detailSnapshot;
            approvalInstances.length = approvalInstLen;
            approvalStages.length = approvalStageLen;
            atomicAuditLogs.length = auditLen;
            throw err;
          } finally {
            if (scopeKey) {
              inFlightLocks.delete(scopeKey);
              releaseLock();
            }
          }
        },
      };

      return {
        repo,
        atomicAuditLogs,
        approvalInstances,
        approvalStages,
      };
    }

    it('records public_anonymous submission.public_submitted atomically without workflow and does not duplicate via TypeScript writer', async () => {
      const tsWriterCalls: RecordAuditEventInput[] = [];
      const auditWriter: AuditLogWriter = {
        async recordEvent(input) {
          tsWriterCalls.push(input);
          return `ts-audit-${tsWriterCalls.length}`;
        },
      };

      const { repo: atomicRepo, atomicAuditLogs } = buildAtomicPublicRepo();
      const auditedService = new SubmissionService(
        formRepo,
        atomicRepo,
        membershipRepo,
        undefined,
        auditWriter,
      );

      const publicFormId = 'form_public_audit_1';
      const publicVerId = 'ver_public_audit_1';
      const publicSchema: FormSchemaV1 = {
        schemaVersion: 1,
        form: { id: publicFormId, key: 'visitor_checkin', title: 'Visitor Check-In', schemaVersion: 1 },
        header: {
          columns: 2,
          sections: [
            {
              id: 'sec_1',
              key: 'sec_1',
              title: 'Visitor Details',
              order: 0,
              fields: [
                { id: 'f_name', key: 'visitor_name', label: 'Visitor Name', type: 'text', order: 0, required: true },
              ],
            },
          ],
        },
        tabs: [
          {
            id: 'tab_notes',
            key: 'notes',
            title: 'Notes',
            type: 'notes',
            order: 0,
            appendOnly: true,
            showAuthor: true,
            showTimestamp: true,
            allowAttachments: false,
            defaultVisibility: 'internal',
          },
        ],
        rules: [],
        workflow: null,
        listView: { columns: [] },
        permissions: {},
        settings: {
          referenceNumber: { enabled: true, prefix: 'VIS-', sequenceLength: 4 },
          publicAccess: { enabled: true, allowAnonymousSubmissions: true },
        },
      };

      formRepo.forms.set(publicFormId, {
        id: publicFormId,
        organization_id: tenantA,
        key: 'visitor_checkin',
        title: 'Visitor Check-In',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'visitor-checkin',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: publicVerId,
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(publicFormId, [
        {
          id: publicVerId,
          form_id: publicFormId,
          organization_id: tenantA,
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: publicSchema,
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);

      const res = await auditedService.submitPublicForm('visitor-checkin', {
        fields: { visitor_name: 'Secret External Visitor Name' },
        notes: [{ text: 'Sensitive private visitor check-in note' }],
      });

      expect(res.status).toBe('submitted');
      expect(tsWriterCalls).toHaveLength(0);
      expect(atomicAuditLogs).toHaveLength(1);
      expect(atomicAuditLogs[0]).toEqual({
        organization_id: tenantA,
        actor_id: null,
        actor_kind: 'public_anonymous',
        event_type: 'submission.public_submitted',
        entity_type: 'form_submission',
        entity_id: res.submissionId,
        action: 'submit_public_form',
        metadata: {
          form_id: publicFormId,
          form_version_id: publicVerId,
          status: 'submitted',
          has_reference_number: true,
          detail_row_count: 0,
          approval_instance_id: null,
        },
      });

      const serialized = JSON.stringify(atomicAuditLogs[0].metadata);
      expect(serialized).not.toContain('Secret External Visitor Name');
      expect(serialized).not.toContain('Sensitive private visitor check-in note');
      expect(serialized).not.toContain(res.referenceNumber ?? 'VIS-');
    });

    it('records both submission.public_submitted and workflow.started atomically when public form triggers workflow', async () => {
      const tsWriterCalls: RecordAuditEventInput[] = [];
      const auditWriter: AuditLogWriter = {
        async recordEvent(input) {
          tsWriterCalls.push(input);
          return `ts-audit-${tsWriterCalls.length}`;
        },
      };

      const { repo: atomicRepo, atomicAuditLogs, approvalInstances, approvalStages } =
        buildAtomicPublicRepo();
      const stubApprovalRepo: ApprovalRepository = {
        createApprovalInstanceWithInitialStage: vi.fn(),
        getSubmissionApprovalHistory: vi.fn(),
        getStageInstanceContext: vi.fn(),
        listPendingTasksForUser: vi.fn(),
        hasAssignedStageForSubmission: vi.fn(),
        decideApprovalStage: vi.fn(),
      };

      const auditedPublicService = new SubmissionService(
        formRepo,
        atomicRepo,
        undefined,
        stubApprovalRepo,
        auditWriter,
      );

      const wfPublicFormId = 'form_public_wf_1';
      const wfPublicVerId = 'ver_public_wf_1';
      const defaultWorkflow = createDefaultFlowWorkflow('Contractor Security Approval');
      const firstApprovalStep = defaultWorkflow.steps.find((s) => s.type === 'approval');
      if (!firstApprovalStep || firstApprovalStep.type !== 'approval') {
        throw new Error('Expected default approval step');
      }
      firstApprovalStep.name = 'Security Gate';
      firstApprovalStep.assignees = [{ type: 'role', value: 'manager' }];

      const wfSchema: FormSchemaV1 = {
        schemaVersion: 1,
        form: { id: wfPublicFormId, key: 'contractor_pass', title: 'Contractor Pass', schemaVersion: 1 },
        header: {
          columns: 1,
          sections: [
            {
              id: 'sec_1',
              key: 'sec_1',
              title: 'Info',
              order: 0,
              fields: [
                { id: 'f_co', key: 'company', label: 'Company', type: 'text', order: 0, required: true },
              ],
            },
          ],
        },
        tabs: [
          {
            id: 'tab_items',
            key: 'items',
            title: 'Items',
            type: 'details',
            order: 0,
            configuration: {
              columns: [{ id: 'col_1', key: 'item', label: 'Item', type: 'text', order: 0, required: true }],
              minRows: 0,
            },
          },
        ],
        rules: [],
        workflow: defaultWorkflow,
        listView: { columns: [] },
        permissions: {},
        settings: {
          publicAccess: { enabled: true, allowAnonymousSubmissions: true },
        },
      };

      formRepo.forms.set(wfPublicFormId, {
        id: wfPublicFormId,
        organization_id: tenantA,
        key: 'contractor_pass',
        title: 'Contractor Pass',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'contractor-pass',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: wfPublicVerId,
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(wfPublicFormId, [
        {
          id: wfPublicVerId,
          form_id: wfPublicFormId,
          organization_id: tenantA,
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: wfSchema,
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);

      const res = await auditedPublicService.submitPublicForm('contractor-pass', {
        fields: { company: 'Acme Builders' },
        details: {
          tab_items: [{ id: 'r1', values: { item: 'Confidential Tool Kit' } }],
        },
      });

      expect(res.status).toBe('pending_approval');
      // Atomic RPC inserts audit rows and approval records directly; TS writer must not duplicate
      expect(tsWriterCalls).toHaveLength(0);
      expect(stubApprovalRepo.createApprovalInstanceWithInitialStage).not.toHaveBeenCalled();
      expect(approvalInstances).toHaveLength(1);
      expect(approvalStages).toHaveLength(1);
      expect(atomicAuditLogs).toHaveLength(2);
      expect(atomicAuditLogs[0]).toEqual({
        organization_id: tenantA,
        actor_id: null,
        actor_kind: 'public_anonymous',
        event_type: 'submission.public_submitted',
        entity_type: 'form_submission',
        entity_id: res.submissionId,
        action: 'submit_public_form',
        metadata: {
          form_id: wfPublicFormId,
          form_version_id: wfPublicVerId,
          status: 'pending_approval',
          has_reference_number: false,
          detail_row_count: 1,
          approval_instance_id: 'inst_atomic_1',
        },
      });
      expect(atomicAuditLogs[1]).toEqual({
        organization_id: tenantA,
        actor_id: null,
        actor_kind: 'public_anonymous',
        event_type: 'workflow.started',
        entity_type: 'approval_instance',
        entity_id: 'inst_atomic_1',
        action: 'start_workflow',
        metadata: {
          submission_id: res.submissionId,
          form_id: wfPublicFormId,
          form_version_id: wfPublicVerId,
          workflow_id: defaultWorkflow.id,
          cycle_number: 1,
          stage_instance_id: 'stage_atomic_1',
          step_id: firstApprovalStep.id,
          stage_name: 'Security Gate',
          assignee_index: 0,
          assigned_approver_id: null,
          assigned_role_key: 'manager',
        },
      });

      const metaDump = JSON.stringify(atomicAuditLogs);
      expect(metaDump).not.toContain('Acme Builders');
      expect(metaDump).not.toContain('Confidential Tool Kit');
    });

    it('emits zero records or audit events when public submission fails validation, inactive org, or cross-tenant access', async () => {
      const { repo: atomicRepo, atomicAuditLogs, approvalInstances } = buildAtomicPublicRepo({
        inactiveOrgIds: new Set([tenantB]),
      });

      const auditedPublicService = new SubmissionService(
        formRepo,
        atomicRepo,
        undefined,
        undefined,
        undefined,
      );

      // Private form rejected
      await expect(
        auditedPublicService.submitPublicForm(formEquipmentId, { fields: { serial: 'SN-1' } }),
      ).rejects.toThrow(/Form not found or unavailable|private/);

      // Inactive org rejected in RPC even if form row existed
      const orgBFormId = 'form_org_b_inactive';
      formRepo.forms.set(orgBFormId, {
        id: orgBFormId,
        organization_id: tenantB,
        key: 'org_b_pub',
        title: 'Org B Pub',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'org-b-pub',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: 'ver_org_b_1',
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(orgBFormId, [
        {
          id: 'ver_org_b_1',
          form_id: orgBFormId,
          organization_id: tenantB,
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: {
            schemaVersion: 1,
            form: { id: orgBFormId, key: 'org_b_pub', title: 'Org B Pub', schemaVersion: 1 },
            header: { columns: 1, sections: [] },
            tabs: [],
            rules: [],
            workflow: null,
            listView: { columns: [] },
            permissions: {},
            settings: { publicAccess: { enabled: true, allowAnonymousSubmissions: true } },
          },
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);

      await expect(
        auditedPublicService.submitPublicForm('org-b-pub', { fields: {} }),
      ).rejects.toThrow('ORGANIZATION_INACTIVE');

      // Cross-tenant version mismatch rejected cleanly
      const mismatchedVersionFormId = 'form_mismatch_ver';
      formRepo.forms.set(mismatchedVersionFormId, {
        id: mismatchedVersionFormId,
        organization_id: tenantA,
        key: 'mismatch_ver',
        title: 'Mismatch Ver',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'mismatch-ver',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: 'ver_other_tenant',
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(mismatchedVersionFormId, [
        {
          id: 'ver_other_tenant',
          form_id: mismatchedVersionFormId,
          organization_id: tenantB, // Cross-tenant mismatch!
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: {
            schemaVersion: 1,
            form: { id: mismatchedVersionFormId, key: 'mismatch_ver', title: 'Mismatch Ver', schemaVersion: 1 },
            header: { columns: 1, sections: [] },
            tabs: [],
            rules: [],
            workflow: null,
            listView: { columns: [] },
            permissions: {},
            settings: { publicAccess: { enabled: true, allowAnonymousSubmissions: true } },
          },
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);
      await expect(
        auditedPublicService.submitPublicForm('mismatch-ver', { fields: {} }),
      ).rejects.toThrow('INVALID_FORM_VERSION');

      expect(atomicAuditLogs).toHaveLength(0);
      expect(approvalInstances).toHaveLength(0);
      expect(
        (await submissionRepo.listSubmissions({ organizationId: tenantB, formId: orgBFormId })).totalCount,
      ).toBe(0);
    });

    it('does not duplicate RPC-exclusive events during authenticated submissions or resubmissions', async () => {
      const recordedEvents: RecordAuditEventInput[] = [];
      const auditWriter: AuditLogWriter = {
        async recordEvent(input) {
          recordedEvents.push(input);
          return `audit-${recordedEvents.length}`;
        },
      };

      const rpcAwareRepo: SubmissionRepository = {
        createSubmission: submissionRepo.createSubmission.bind(submissionRepo),
        getSubmissionById: submissionRepo.getSubmissionById.bind(submissionRepo),
        getSubmissionDetailRows: submissionRepo.getSubmissionDetailRows.bind(submissionRepo),
        listSubmissions: submissionRepo.listSubmissions.bind(submissionRepo),
        async createAuthenticatedSubmission(p) {
          return submissionRepo.createSubmission({
            organizationId: p.organizationId,
            formId: p.formId,
            formVersionId: p.formVersionId,
            referenceNumber: p.referenceNumber,
            status: p.status,
            dataJsonb: p.dataJsonb,
            createdBy: employeeUser,
            submittedBy: employeeUser,
            detailRows: p.detailRows,
          });
        },
        async resubmitReturnedSubmission(p) {
          const existing = await submissionRepo.getSubmissionById(p.submissionId, p.organizationId);
          if (!existing) throw new Error('Not found');
          existing.status = p.status;
          existing.data_jsonb = p.dataJsonb;
          return existing;
        },
      };

      const auditedService = new SubmissionService(
        formRepo,
        rpcAwareRepo,
        membershipRepo,
        undefined,
        auditWriter,
      );

      const submitRes = await auditedService.submitAuthenticatedForm({
        userId: employeeUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        payload: {
          fields: { equipment_name: 'Generator X', rating: 4 },
        },
      });
      submitRes.submission.status = 'returned';

      await auditedService.resubmitSubmission({
        userId: employeeUser,
        organizationId: tenantA,
        submissionId: submitRes.submission.id,
        payload: {
          fields: { equipment_name: 'Generator X', rating: 5 },
        },
      });

      expect(recordedEvents).toHaveLength(0);
    });

    it('records submission.exported_csv on successful CSV exports with safe metadata and omits events on denied/cross-tenant exports', async () => {
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV2,
        referenceNumber: 'EQ-SECRET-QUERY-001',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Generator A', rating: 5 } },
        createdBy: employeeUser,
        submittedBy: employeeUser,
      });
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV2,
        referenceNumber: 'EQ-ADMIN-002',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Compressor B', rating: 3 } },
        createdBy: adminUser,
        submittedBy: adminUser,
      });

      const recordedEvents: RecordAuditEventInput[] = [];
      const auditWriter: AuditLogWriter = {
        async recordEvent(input) {
          recordedEvents.push(input);
          return `audit-${recordedEvents.length}`;
        },
      };

      const auditedService = new SubmissionService(
        formRepo,
        submissionRepo,
        membershipRepo,
        undefined,
        auditWriter,
      );

      // Admin exports filtered equipment inspection submissions without logging query text or CSV contents
      const adminExport = await auditedService.exportSubmissionsCsv({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
        status: 'submitted',
        referenceNumber: 'EQ-SECRET-QUERY',
      });
      expect(adminExport.rowCount).toBe(1);

      expect(recordedEvents).toHaveLength(1);
      expect(recordedEvents[0]).toEqual({
        organization_id: tenantA,
        actor_id: adminUser,
        actor_kind: 'authenticated_member',
        event_type: 'submission.exported_csv',
        entity_type: 'form',
        entity_id: formEquipmentId,
        action: 'export_submissions_csv',
        metadata: {
          form_id: formEquipmentId,
          form_key: 'equipment_inspection',
          row_count: adminExport.rowCount,
          scope: 'all',
          has_status_filter: true,
          has_reference_filter: true,
          has_date_filter: false,
        },
      });

      const serializedAdminMeta = JSON.stringify(recordedEvents[0].metadata);
      expect(serializedAdminMeta).not.toContain('EQ-SECRET-QUERY');
      expect(serializedAdminMeta).not.toContain('csv');
      expect(serializedAdminMeta).not.toContain('serial_number');

      // Employee with readOwn exports own scope
      const empExport = await auditedService.exportSubmissionsCsv({
        userId: employeeUser,
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(recordedEvents).toHaveLength(2);
      expect(recordedEvents[1]).toEqual({
        organization_id: tenantA,
        actor_id: employeeUser,
        actor_kind: 'authenticated_member',
        event_type: 'submission.exported_csv',
        entity_type: 'form',
        entity_id: formEquipmentId,
        action: 'export_submissions_csv',
        metadata: {
          form_id: formEquipmentId,
          form_key: 'equipment_inspection',
          row_count: empExport.rowCount,
          scope: 'own',
          has_status_filter: false,
          has_reference_filter: false,
          has_date_filter: false,
        },
      });

      recordedEvents.length = 0;

      // Cross-tenant export denied -> zero audit events
      await expect(
        auditedService.exportSubmissionsCsv({
          userId: adminUser,
          organizationId: tenantB,
          formId: formEquipmentId,
        }),
      ).rejects.toThrow(/Form not found or inaccessible/);

      // Unauthorized role on incident_report (employee excluded from readAll and readOwn) -> zero audit events
      await expect(
        auditedService.exportSubmissionsCsv({
          userId: employeeUser,
          organizationId: tenantA,
          formId: formIncidentId,
        }),
      ).rejects.toThrow(/Unauthorized: Role "employee" is not permitted to export/);

      expect(recordedEvents).toHaveLength(0);
    });

    describe('Atomic Rollback & Retry Guarantee', () => {
    it('rolls back public submission and detail rows when submission.public_submitted audit fails, and retry leaves zero duplicates', async () => {
      const publicFormId = 'form_pub_audit_fail';
      const publicVerId = 'ver_pub_audit_fail';
      const schema: FormSchemaV1 = {
        schemaVersion: 1,
        form: { id: publicFormId, key: 'pub_audit_fail', title: 'Public Audit Fail', schemaVersion: 1 },
        header: {
          columns: 1,
          sections: [
            {
              id: 'sec_1',
              key: 'sec_1',
              title: 'Info',
              order: 0,
              fields: [
                { id: 'f_visitor', key: 'visitor', label: 'Visitor', type: 'text', order: 0, required: true },
              ],
            },
          ],
        },
        tabs: [
          {
            id: 'tab_items',
            key: 'items',
            title: 'Items',
            type: 'details',
            order: 0,
            configuration: {
              columns: [{ id: 'c_1', key: 'item', label: 'Item', type: 'text', order: 0, required: true }],
              minRows: 0,
            },
          },
        ],
        rules: [],
        workflow: null,
        listView: { columns: [] },
        permissions: {},
        settings: { publicAccess: { enabled: true, allowAnonymousSubmissions: true } },
      };

      formRepo.forms.set(publicFormId, {
        id: publicFormId,
        organization_id: tenantA,
        key: 'pub_audit_fail',
        title: 'Public Audit Fail',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'pub-audit-fail',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: publicVerId,
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(publicFormId, [
        {
          id: publicVerId,
          form_id: publicFormId,
          organization_id: tenantA,
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: schema,
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);

      const { repo: atomicRepo, atomicAuditLogs } = buildAtomicPublicRepo({
        failOn: 'submission_audit',
      });
      const auditedPublicService = new SubmissionService(
        formRepo,
        atomicRepo,
        undefined,
        undefined,
        undefined,
      );

      await expect(
        auditedPublicService.submitPublicForm('pub-audit-fail', {
          fields: { visitor: 'Alice' },
          details: { tab_items: [{ id: 'r1', values: { item: 'Laptop' } }] },
        }),
      ).rejects.toThrow('AUDIT_LOG_ERROR: Failed during submission.public_submitted');

      // Complete rollback: zero submissions, zero detail rows, zero audit logs
      const persistedAfterFailure = await submissionRepo.listSubmissions({
        organizationId: tenantA,
        formId: publicFormId,
      });
      expect(persistedAfterFailure.totalCount).toBe(0);
      expect(submissionRepo.detailRows.size).toBe(0);
      expect(atomicAuditLogs).toHaveLength(0);

      // Safe retry after rollback leaves exactly 1 submission and 1 audit log (no duplicates)
      const retryResult = await auditedPublicService.submitPublicForm('pub-audit-fail', {
        fields: { visitor: 'Alice' },
        details: { tab_items: [{ id: 'r1', values: { item: 'Laptop' } }] },
      });
      expect(retryResult.submissionId).toBeDefined();

      const persistedAfterRetry = await submissionRepo.listSubmissions({
        organizationId: tenantA,
        formId: publicFormId,
      });
      expect(persistedAfterRetry.totalCount).toBe(1);
      expect(persistedAfterRetry.submissions[0].id).toBe(retryResult.submissionId);
      expect(atomicAuditLogs).toHaveLength(1);
    });

    it('rolls back submission, approval instance, stage, and first audit log when workflow.started fails, and retry leaves no duplicates', async () => {
      const publicWfFormId = 'form_pub_wf_audit_fail';
      const publicWfVerId = 'ver_pub_wf_audit_fail';
      const defaultWorkflow = createDefaultFlowWorkflow('Public WF Audit Fail');

      const schema: FormSchemaV1 = {
        schemaVersion: 1,
        form: {
          id: publicWfFormId,
          key: 'pub_wf_audit_fail',
          title: 'Public WF Audit Fail',
          schemaVersion: 1,
        },
        header: {
          columns: 1,
          sections: [
            {
              id: 'sec_1',
              key: 'sec_1',
              title: 'Info',
              order: 0,
              fields: [
                { id: 'f_req', key: 'company', label: 'Company', type: 'text', order: 0, required: true },
              ],
            },
          ],
        },
        tabs: [],
        rules: [],
        workflow: defaultWorkflow,
        listView: { columns: [] },
        permissions: {},
        settings: { publicAccess: { enabled: true, allowAnonymousSubmissions: true } },
      };

      formRepo.forms.set(publicWfFormId, {
        id: publicWfFormId,
        organization_id: tenantA,
        key: 'pub_wf_audit_fail',
        title: 'Public WF Audit Fail',
        description: null,
        status: 'active',
        is_public: true,
        public_slug: 'pub-wf-audit-fail',
        created_by: adminUser,
        current_draft_version_id: null,
        current_published_version_id: publicWfVerId,
        archived_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      formRepo.versions.set(publicWfFormId, [
        {
          id: publicWfVerId,
          form_id: publicWfFormId,
          organization_id: tenantA,
          version_number: 1,
          status: 'published',
          schema_version: 1,
          schema_jsonb: schema,
          change_note: null,
          created_by: adminUser,
          published_at: new Date().toISOString(),
          published_by: adminUser,
          created_at: new Date().toISOString(),
        },
      ]);

      const { repo: atomicRepo, atomicAuditLogs, approvalInstances, approvalStages } =
        buildAtomicPublicRepo({ failOn: 'workflow_audit' });
      const stubApprovalRepo: ApprovalRepository = {
        createApprovalInstanceWithInitialStage: vi.fn(),
        getSubmissionApprovalHistory: vi.fn(),
        getStageInstanceContext: vi.fn(),
        listPendingTasksForUser: vi.fn(),
        hasAssignedStageForSubmission: vi.fn(),
        decideApprovalStage: vi.fn(),
      };

      const auditedPublicService = new SubmissionService(
        formRepo,
        atomicRepo,
        undefined,
        stubApprovalRepo,
        undefined,
      );

      await expect(
        auditedPublicService.submitPublicForm('pub-wf-audit-fail', {
          fields: { company: 'Acme Corp' },
        }),
      ).rejects.toThrow('AUDIT_LOG_ERROR: Failed during workflow.started');

      // Full rollback: zero submissions, zero approvals/stages, zero audit logs
      expect(
        (await submissionRepo.listSubmissions({ organizationId: tenantA, formId: publicWfFormId })).totalCount,
      ).toBe(0);
      expect(approvalInstances).toHaveLength(0);
      expect(approvalStages).toHaveLength(0);
      expect(atomicAuditLogs).toHaveLength(0);

      // Safe retry succeeds cleanly with exactly 1 submission, 1 approval instance/stage, and 2 audit logs
      const retryRes = await auditedPublicService.submitPublicForm('pub-wf-audit-fail', {
        fields: { company: 'Acme Corp' },
      });
      expect(retryRes.status).toBe('pending_approval');
      expect(
        (await submissionRepo.listSubmissions({ organizationId: tenantA, formId: publicWfFormId })).totalCount,
      ).toBe(1);
      expect(approvalInstances).toHaveLength(1);
      expect(approvalStages).toHaveLength(1);
      expect(atomicAuditLogs).toHaveLength(2);
    });

    it('wraps exportSubmissionsCsv audit rejection with AUDIT_LOG_FAILED, blocks CSV output, and allows idempotent retry', async () => {
      await submissionRepo.createSubmission({
        organizationId: tenantA,
        formId: formEquipmentId,
        formVersionId: formVersionEquipmentV2,
        referenceNumber: 'EQ-EXPORT-FAIL-1',
        status: 'submitted',
        dataJsonb: { fields: { equipment_name: 'Pump 9' } },
        createdBy: adminUser,
        submittedBy: adminUser,
      });

      const recordEventSpy = vi
        .fn()
        .mockRejectedValueOnce(
          new Error('Failed to record audit event (submission.exported_csv): audit service down'),
        )
        .mockResolvedValueOnce('audit-export-retry-1');

      const auditedService = new SubmissionService(
        formRepo,
        submissionRepo,
        membershipRepo,
        undefined,
        { recordEvent: recordEventSpy },
      );

      await expect(
        auditedService.exportSubmissionsCsv({
          userId: adminUser,
          organizationId: tenantA,
          formId: formEquipmentId,
        }),
      ).rejects.toThrow('AUDIT_LOG_FAILED: Failed to record audit event (submission.exported_csv)');

      // Retrying CSV export once audit recovers succeeds without duplicating business rows
      const retryExport = await auditedService.exportSubmissionsCsv({
        userId: adminUser,
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(retryExport.rowCount).toBe(1);
      expect(retryExport.csv).toContain('EQ-EXPORT-FAIL-1');
      expect(recordEventSpy).toHaveBeenCalledTimes(2);

      const persisted = await submissionRepo.listSubmissions({
        organizationId: tenantA,
        formId: formEquipmentId,
      });
      expect(persisted.totalCount).toBe(1);
    });
    });

    describe('Idempotency, Concurrency, Rollback & Attempt Separation', () => {
      function setupPublicWorkflowForm(formId: string, slug: string) {
        const verId = `ver_${formId}`;
        const defaultWorkflow = createDefaultFlowWorkflow(`WF ${slug}`);
        const schema: FormSchemaV1 = {
          schemaVersion: 1,
          form: { id: formId, key: slug, title: `Form ${slug}`, schemaVersion: 1 },
          header: {
            columns: 1,
            sections: [
              {
                id: 'sec_1',
                key: 'sec_1',
                title: 'Info',
                order: 0,
                fields: [
                  { id: 'f_visitor', key: 'visitor', label: 'Visitor', type: 'text', order: 0, required: true },
                ],
              },
            ],
          },
          tabs: [],
          rules: [],
          workflow: defaultWorkflow,
          listView: { columns: [] },
          permissions: {},
          settings: {
            referenceNumber: { enabled: true, prefix: 'IDEM-', sequenceLength: 6 },
            publicAccess: { enabled: true, allowAnonymousSubmissions: true },
          },
        };

        formRepo.forms.set(formId, {
          id: formId,
          organization_id: tenantA,
          key: slug,
          title: `Form ${slug}`,
          description: null,
          status: 'active',
          is_public: true,
          public_slug: slug,
          created_by: adminUser,
          current_draft_version_id: null,
          current_published_version_id: verId,
          archived_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        formRepo.versions.set(formId, [
          {
            id: verId,
            form_id: formId,
            organization_id: tenantA,
            version_number: 1,
            status: 'published',
            schema_version: 1,
            schema_jsonb: schema,
            change_note: null,
            created_by: adminUser,
            published_at: new Date().toISOString(),
            published_by: adminUser,
            created_at: new Date().toISOString(),
          },
        ]);
      }

      it('deduplicates concurrent requests sharing the same idempotency key and returns identical submission/referenceNumber', async () => {
        const formId = 'form_idem_concurrent';
        setupPublicWorkflowForm(formId, 'idem-concurrent');

        const { repo: atomicRepo, atomicAuditLogs, approvalInstances, approvalStages } =
          buildAtomicPublicRepo({ simulateAsyncCommit: true });
        const auditedPublicService = new SubmissionService(
          formRepo,
          atomicRepo,
          undefined,
          {
            createApprovalInstanceWithInitialStage: vi.fn(),
            getSubmissionApprovalHistory: vi.fn(),
            getStageInstanceContext: vi.fn(),
            listPendingTasksForUser: vi.fn(),
            hasAssignedStageForSubmission: vi.fn(),
            decideApprovalStage: vi.fn(),
          },
        );

        const attemptKey = 'attempt-uuid-1111-2222-3333';
        const [first, second] = await Promise.all([
          auditedPublicService.submitPublicForm(
            'idem-concurrent',
            { fields: { visitor: 'Concurrent User' } },
            { idempotencyKey: attemptKey },
          ),
          auditedPublicService.submitPublicForm(
            'idem-concurrent',
            { fields: { visitor: 'Concurrent User' } },
            { idempotencyKey: attemptKey },
          ),
        ]);

        expect(first).toEqual(second);
        expect(first.submissionId).toBeDefined();
        expect(first.referenceNumber).toMatch(/^IDEM-/);
        expect(first.status).toBe('pending_approval');

        const persisted = await submissionRepo.listSubmissions({
          organizationId: tenantA,
          formId,
        });
        expect(persisted.totalCount).toBe(1);
        expect(approvalInstances).toHaveLength(1);
        expect(approvalStages).toHaveLength(1);
        expect(atomicAuditLogs).toHaveLength(2);
      });

      it('replays the original committed result on retry after successful commit and preserves existing submission/referenceNumber', async () => {
        const formId = 'form_idem_retry_commit';
        setupPublicWorkflowForm(formId, 'idem-retry-commit');

        const { repo: atomicRepo, atomicAuditLogs, approvalInstances } = buildAtomicPublicRepo();
        const auditedPublicService = new SubmissionService(
          formRepo,
          atomicRepo,
          undefined,
          {
            createApprovalInstanceWithInitialStage: vi.fn(),
            getSubmissionApprovalHistory: vi.fn(),
            getStageInstanceContext: vi.fn(),
            listPendingTasksForUser: vi.fn(),
            hasAssignedStageForSubmission: vi.fn(),
            decideApprovalStage: vi.fn(),
          },
        );

        const attemptKey = 'attempt-committed-retry-1234';
        const initial = await auditedPublicService.submitPublicForm(
          'idem-retry-commit',
          { fields: { visitor: 'Retry User' } },
          { idempotencyKey: attemptKey },
        );
        const replay = await auditedPublicService.submitPublicForm(
          'idem-retry-commit',
          { fields: { visitor: 'Retry User' } },
          { idempotencyKey: attemptKey },
        );

        expect(replay).toEqual(initial);
        expect(
          (await submissionRepo.listSubmissions({ organizationId: tenantA, formId })).totalCount,
        ).toBe(1);
        expect(approvalInstances).toHaveLength(1);
        expect(atomicAuditLogs).toHaveLength(2);
      });

      it('does not reserve an idempotency key when transaction rolls back on audit failure, allowing clean retry with same key', async () => {
        const formId = 'form_idem_rollback';
        setupPublicWorkflowForm(formId, 'idem-rollback');

        const { repo: atomicRepo, atomicAuditLogs, approvalInstances } = buildAtomicPublicRepo({
          failOn: 'workflow_audit',
        });
        const auditedPublicService = new SubmissionService(
          formRepo,
          atomicRepo,
          undefined,
          {
            createApprovalInstanceWithInitialStage: vi.fn(),
            getSubmissionApprovalHistory: vi.fn(),
            getStageInstanceContext: vi.fn(),
            listPendingTasksForUser: vi.fn(),
            hasAssignedStageForSubmission: vi.fn(),
            decideApprovalStage: vi.fn(),
          },
        );

        const attemptKey = 'attempt-rollback-key-9999';
        await expect(
          auditedPublicService.submitPublicForm(
            'idem-rollback',
            { fields: { visitor: 'Rollback User' } },
            { idempotencyKey: attemptKey },
          ),
        ).rejects.toThrow('AUDIT_LOG_ERROR: Failed during workflow.started');

        expect(
          (await submissionRepo.listSubmissions({ organizationId: tenantA, formId })).totalCount,
        ).toBe(0);
        expect(approvalInstances).toHaveLength(0);
        expect(atomicAuditLogs).toHaveLength(0);

        // Retrying with the EXACT same idempotencyKey after rollback succeeds cleanly
        const retryResult = await auditedPublicService.submitPublicForm(
          'idem-rollback',
          { fields: { visitor: 'Rollback User' } },
          { idempotencyKey: attemptKey },
        );
        expect(retryResult.status).toBe('pending_approval');
        expect(
          (await submissionRepo.listSubmissions({ organizationId: tenantA, formId })).totalCount,
        ).toBe(1);
        expect(approvalInstances).toHaveLength(1);
        expect(atomicAuditLogs).toHaveLength(2);
      });

      it('allows separate attempts (distinct keys or distinct forms) to create separate legitimate submissions and rejects malformed keys', async () => {
        const formOne = 'form_idem_multi_1';
        const formTwo = 'form_idem_multi_2';
        setupPublicWorkflowForm(formOne, 'idem-multi-1');
        setupPublicWorkflowForm(formTwo, 'idem-multi-2');

        const { repo: atomicRepo, atomicAuditLogs, approvalInstances } = buildAtomicPublicRepo();
        const auditedPublicService = new SubmissionService(
          formRepo,
          atomicRepo,
          undefined,
          {
            createApprovalInstanceWithInitialStage: vi.fn(),
            getSubmissionApprovalHistory: vi.fn(),
            getStageInstanceContext: vi.fn(),
            listPendingTasksForUser: vi.fn(),
            hasAssignedStageForSubmission: vi.fn(),
            decideApprovalStage: vi.fn(),
          },
        );

        // Malformed idempotency key rejected before touching repository
        await expect(
          auditedPublicService.submitPublicForm(
            'idem-multi-1',
            { fields: { visitor: 'Bad Key' } },
            { idempotencyKey: 'bad key!' },
          ),
        ).rejects.toThrow('Invalid Idempotency-Key format');

        // Two distinct keys on same form create two distinct submissions & workflows
        const subA = await auditedPublicService.submitPublicForm(
          'idem-multi-1',
          { fields: { visitor: 'Person A' } },
          { idempotencyKey: 'shared-or-attempt-key-0001' },
        );
        const subB = await auditedPublicService.submitPublicForm(
          'idem-multi-1',
          { fields: { visitor: 'Person B' } },
          { idempotencyKey: 'shared-or-attempt-key-0002' },
        );
        expect(subA.submissionId).not.toBe(subB.submissionId);

        // Same key value reused on a different form is scoped separately and creates its own submission
        const subOtherForm = await auditedPublicService.submitPublicForm(
          'idem-multi-2',
          { fields: { visitor: 'Person C' } },
          { idempotencyKey: 'shared-or-attempt-key-0001' },
        );
        expect(subOtherForm.submissionId).not.toBe(subA.submissionId);

        expect(
          (await submissionRepo.listSubmissions({ organizationId: tenantA, formId: formOne }))
            .totalCount,
        ).toBe(2);
        expect(
          (await submissionRepo.listSubmissions({ organizationId: tenantA, formId: formTwo }))
            .totalCount,
        ).toBe(1);
        expect(approvalInstances).toHaveLength(3);
        expect(atomicAuditLogs).toHaveLength(6);
      });
    });
  });
});

