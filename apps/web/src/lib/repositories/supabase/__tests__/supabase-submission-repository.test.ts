import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SupabaseSubmissionRepository } from '../supabase-submission-repository';

const { rpc, from } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc, from }),
}));

describe('SupabaseSubmissionRepository atomic public submission RPC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invokes create_public_submission without caller organizationId and reloads using DB-derived organization_id', async () => {
    const expectedSubmission = {
      id: 'sub-pub-1',
      organization_id: 'org-verified-1',
      form_id: 'form-1',
      form_version_id: 'ver-1',
      reference_number: 'VIS-0001',
      status: 'pending_approval',
      data_jsonb: { fields: { visitor: 'Jane' }, notes: [], documents: [] },
      created_by: null,
      submitted_by: null,
      created_at: '2026-12-02T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
      submitted_at: '2026-12-02T00:00:00Z',
      completed_at: null,
    };

    rpc.mockResolvedValue({
      data: {
        submission_id: 'sub-pub-1',
        organization_id: 'org-verified-1',
        reference_number: 'VIS-0001',
        status: 'pending_approval',
        approval_instance_id: 'inst-1',
        stage_instance_id: 'stage-1',
      },
      error: null,
    });

    const maybeSingle = vi.fn().mockResolvedValue({ data: expectedSubmission, error: null });
    const eqOrg = vi.fn(() => ({ maybeSingle }));
    const eqId = vi.fn(() => ({ eq: eqOrg }));
    const select = vi.fn(() => ({ eq: eqId }));
    from.mockReturnValue({ select });

    const repo = new SupabaseSubmissionRepository({ rpc, from } as any);
    const created = await repo.createPublicSubmission({
      formId: 'form-1',
      formVersionId: 'ver-1',
      referenceNumber: 'VIS-0001',
      status: 'pending_approval',
      dataJsonb: { fields: { visitor: 'Jane' }, notes: [], documents: [] },
      idempotencyKey: 'idem-key-12345678',
      detailRows: [{ tabId: 'tab_items', rowOrder: 0, dataJsonb: { item: 'Badge' } }],
      workflowStart: {
        workflowId: 'wf-1',
        stepId: 'step-1',
        stageName: 'Security Gate',
        assigneeIndex: 0,
        assignedApproverId: null,
        assignedRoleKey: 'manager',
      },
    });

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('create_public_submission', {
      p_form_id: 'form-1',
      p_form_version_id: 'ver-1',
      p_reference_number: 'VIS-0001',
      p_status: 'pending_approval',
      p_data_jsonb: { fields: { visitor: 'Jane' }, notes: [], documents: [] },
      p_detail_rows: [{ tab_id: 'tab_items', row_order: 0, data_jsonb: { item: 'Badge' } }],
      p_workflow_id: 'wf-1',
      p_first_step_id: 'step-1',
      p_first_stage_name: 'Security Gate',
      p_first_assignee_index: 0,
      p_first_assigned_approver_id: null,
      p_first_assigned_role_key: 'manager',
      p_idempotency_key: 'idem-key-12345678',
    });

    expect(from).toHaveBeenCalledWith('form_submissions');
    expect(eqId).toHaveBeenCalledWith('id', 'sub-pub-1');
    expect(eqOrg).toHaveBeenCalledWith('organization_id', 'org-verified-1');
    expect(created).toEqual(expectedSubmission);
  });

  it('propagates RPC failure without fallback inserts or reloads', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'AUDIT_LOG_IMMUTABLE: Audit failure rolled back submission' },
    });

    const repo = new SupabaseSubmissionRepository({ rpc, from } as any);
    await expect(
      repo.createPublicSubmission({
        formId: 'form-1',
        formVersionId: 'ver-1',
        status: 'submitted',
        dataJsonb: { fields: {}, notes: [], documents: [] },
      }),
    ).rejects.toThrow('AUDIT_LOG_IMMUTABLE: Audit failure rolled back submission');

    expect(from).not.toHaveBeenCalled();
  });
});
