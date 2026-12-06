-- Migration: 20261202000000_phase9_public_submission_atomic_rpc.sql
-- Description: Phase 9.1 Stage 4 Remediation — Atomic public submission, detail rows,
--              initial workflow/approval stage creation, audit logging, and idempotency enforcement
--              within a single database transaction.

-- 1. Enforce attempt-level idempotency scoped to (organization_id, form_id) at the DB level.
ALTER TABLE public.form_submissions
  ADD COLUMN IF NOT EXISTS idempotency_key text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_form_submissions_public_idempotency
  ON public.form_submissions (organization_id, form_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Drop any prior 12-argument overload so only the hardened 13-argument signature exists.
DROP FUNCTION IF EXISTS public.create_public_submission(
  uuid, uuid, text, text, jsonb, jsonb, text, text, text, integer, uuid, text
);

-- 2. Atomic public submission + workflow start + audit logging + idempotent replay RPC
CREATE OR REPLACE FUNCTION public.create_public_submission(
  p_form_id uuid,
  p_form_version_id uuid,
  p_reference_number text DEFAULT NULL,
  p_status text DEFAULT 'submitted',
  p_data_jsonb jsonb DEFAULT '{}'::jsonb,
  p_detail_rows jsonb DEFAULT '[]'::jsonb,
  p_workflow_id text DEFAULT NULL,
  p_first_step_id text DEFAULT NULL,
  p_first_stage_name text DEFAULT NULL,
  p_first_assignee_index integer DEFAULT 0,
  p_first_assigned_approver_id uuid DEFAULT NULL,
  p_first_assigned_role_key text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_form public.forms%ROWTYPE;
  v_org_status text;
  v_version public.form_versions%ROWTYPE;
  v_public_access jsonb;
  v_expiry_text text;
  v_expires_at timestamptz;
  v_clean_idempotency_key text := nullif(btrim(COALESCE(p_idempotency_key, '')), '');
  v_submission_id uuid := gen_random_uuid();
  v_inserted_submission_id uuid;
  v_existing_sub public.form_submissions%ROWTYPE;
  v_approval_instance_id uuid;
  v_stage_instance_id uuid;
  v_first_stage_label text;
  v_detail_row_count integer := 0;
  v_row jsonb;
  v_sub_metadata jsonb;
  v_wf_metadata jsonb;
BEGIN
  -- Strictly disallow execution from authenticated user JWT contexts.
  -- Execution is restricted to server-side service_role calls (publicSubmissionService).
  IF v_caller_uid IS NOT NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Authenticated user context cannot execute public anonymous submission RPC.';
  END IF;

  IF p_form_id IS NULL OR p_form_version_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_REQUEST: form_id and form_version_id are required.';
  END IF;

  IF v_clean_idempotency_key IS NOT NULL THEN
    IF length(v_clean_idempotency_key) < 8 OR length(v_clean_idempotency_key) > 128
       OR v_clean_idempotency_key !~ '^[A-Za-z0-9._:-]+$' THEN
      RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY: Idempotency key must be 8-128 safe characters.';
    END IF;
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('submitted', 'pending_approval', 'approved', 'rejected', 'completed') THEN
    RAISE EXCEPTION 'INVALID_SUBMISSION_STATUS: Unsupported public submission initial status.';
  END IF;

  IF p_data_jsonb IS NOT NULL AND jsonb_typeof(p_data_jsonb) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_PAYLOAD: data_jsonb must be a JSON object.';
  END IF;

  IF p_detail_rows IS NOT NULL AND jsonb_typeof(p_detail_rows) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_PAYLOAD: detail_rows must be a JSON array.';
  END IF;

  -- Lock form row with FOR SHARE so archival or public-access revocation cannot race mid-transaction.
  -- Organization identity is derived strictly from the verified form row, never from caller input.
  SELECT f.* INTO v_form
  FROM public.forms f
  WHERE f.id = p_form_id
  FOR SHARE;

  IF NOT FOUND OR v_form.archived_at IS NOT NULL OR v_form.status <> 'active' THEN
    RAISE EXCEPTION 'FORM_NOT_FOUND: Form not found or unavailable.';
  END IF;

  IF v_form.is_public IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PUBLIC_ACCESS_DISABLED: This form is private and does not accept public submissions.';
  END IF;

  SELECT o.status INTO v_org_status
  FROM public.organizations o
  WHERE o.id = v_form.organization_id;

  IF NOT FOUND OR v_org_status <> 'active' THEN
    RAISE EXCEPTION 'ORGANIZATION_INACTIVE: Target organization not found or unavailable.';
  END IF;

  -- Verify published version belongs to the exact form and derived organization and is currently published.
  SELECT fv.* INTO v_version
  FROM public.form_versions fv
  WHERE fv.id = p_form_version_id
    AND fv.form_id = v_form.id
    AND fv.organization_id = v_form.organization_id
    AND fv.status = 'published'
    AND v_form.current_published_version_id = fv.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_FORM_VERSION: Active published form version not found for public submission.';
  END IF;

  -- Independently verify anonymous submission setting & expiry date from published schema.
  v_public_access := COALESCE(v_version.schema_jsonb->'settings'->'publicAccess', '{}'::jsonb);

  IF (v_public_access->>'allowAnonymousSubmissions') = 'false' THEN
    RAISE EXCEPTION 'ANONYMOUS_SUBMISSIONS_DISABLED: This form does not accept anonymous submissions.';
  END IF;

  v_expiry_text := nullif(btrim(COALESCE(v_public_access->>'expiryDate', '')), '');
  IF v_expiry_text IS NOT NULL THEN
    BEGIN
      v_expires_at := v_expiry_text::timestamptz;
    EXCEPTION
      WHEN others THEN
        v_expires_at := NULL;
    END;
    IF v_expires_at IS NOT NULL AND v_expires_at < v_now THEN
      RAISE EXCEPTION 'PUBLIC_FORM_EXPIRED: This public form link has expired.';
    END IF;
  END IF;

  -- Fast-path replay check after verifying form/org/public/expiry access
  IF v_clean_idempotency_key IS NOT NULL THEN
    SELECT fs.* INTO v_existing_sub
    FROM public.form_submissions fs
    WHERE fs.organization_id = v_form.organization_id
      AND fs.form_id = v_form.id
      AND fs.idempotency_key = v_clean_idempotency_key;

    IF FOUND THEN
      SELECT ai.id INTO v_approval_instance_id
      FROM public.approval_instances ai
      WHERE ai.submission_id = v_existing_sub.id
        AND ai.organization_id = v_form.organization_id
        AND ai.cycle_number = 1;

      IF v_approval_instance_id IS NOT NULL THEN
        SELECT asi.id INTO v_stage_instance_id
        FROM public.approval_stage_instances asi
        WHERE asi.approval_instance_id = v_approval_instance_id
          AND asi.organization_id = v_form.organization_id
          AND asi.stage_order = 0;
      END IF;

      RETURN jsonb_build_object(
        'submission_id', v_existing_sub.id,
        'organization_id', v_existing_sub.organization_id,
        'reference_number', v_existing_sub.reference_number,
        'status', v_existing_sub.status,
        'approval_instance_id', v_approval_instance_id,
        'stage_instance_id', v_stage_instance_id,
        'idempotent_replay', true
      );
    END IF;
  END IF;

  -- Independently verify workflow & approver integrity when starting an approval workflow.
  IF p_first_step_id IS NOT NULL THEN
    IF jsonb_typeof(v_version.schema_jsonb->'workflow') <> 'object'
       OR COALESCE((v_version.schema_jsonb->'workflow'->>'enabled')::boolean, false) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'INVALID_WORKFLOW: Public workflow cannot start when published workflow is disabled.';
    END IF;

    IF p_first_assigned_approver_id IS NOT NULL AND NOT EXISTS (
      SELECT 1
      FROM public.organization_memberships m
      WHERE m.organization_id = v_form.organization_id
        AND m.user_id = p_first_assigned_approver_id
        AND m.status = 'active'
    ) THEN
      RAISE EXCEPTION 'INVALID_WORKFLOW_ASSIGNEE: Assigned approver is not an active member of this organization.';
    END IF;

    IF p_first_assigned_role_key IS NOT NULL
       AND p_first_assigned_role_key NOT IN ('super_admin', 'business_admin', 'manager', 'employee') THEN
      RAISE EXCEPTION 'INVALID_WORKFLOW_ASSIGNEE: Unsupported assigned approver role.';
    END IF;
  END IF;

  -- 1. Persist public submission with concurrency-safe idempotency guard.
  -- If two concurrent transactions share (organization_id, form_id, idempotency_key):
  --   - Winner receives v_inserted_submission_id and completes workflow/audit writes.
  --   - Loser blocks on index lock until winner commits or aborts:
  --       * If winner commits -> DO NOTHING returns NULL -> loser replays committed result.
  --       * If winner rolls back -> loser inserts cleanly (key was never reserved).
  INSERT INTO public.form_submissions (
    id,
    organization_id,
    form_id,
    form_version_id,
    reference_number,
    status,
    data_jsonb,
    created_by,
    submitted_by,
    idempotency_key,
    created_at,
    updated_at,
    submitted_at,
    completed_at
  ) VALUES (
    v_submission_id,
    v_form.organization_id,
    v_form.id,
    v_version.id,
    p_reference_number,
    p_status,
    COALESCE(p_data_jsonb, '{}'::jsonb),
    NULL,
    NULL,
    v_clean_idempotency_key,
    v_now,
    v_now,
    v_now,
    CASE WHEN p_status IN ('approved', 'rejected', 'completed') THEN v_now ELSE NULL END
  )
  ON CONFLICT (organization_id, form_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL
    DO NOTHING
  RETURNING id INTO v_inserted_submission_id;

  IF v_inserted_submission_id IS NULL AND v_clean_idempotency_key IS NOT NULL THEN
    SELECT fs.* INTO v_existing_sub
    FROM public.form_submissions fs
    WHERE fs.organization_id = v_form.organization_id
      AND fs.form_id = v_form.id
      AND fs.idempotency_key = v_clean_idempotency_key;

    IF FOUND THEN
      SELECT ai.id INTO v_approval_instance_id
      FROM public.approval_instances ai
      WHERE ai.submission_id = v_existing_sub.id
        AND ai.organization_id = v_form.organization_id
        AND ai.cycle_number = 1;

      IF v_approval_instance_id IS NOT NULL THEN
        SELECT asi.id INTO v_stage_instance_id
        FROM public.approval_stage_instances asi
        WHERE asi.approval_instance_id = v_approval_instance_id
          AND asi.organization_id = v_form.organization_id
          AND asi.stage_order = 0;
      END IF;

      RETURN jsonb_build_object(
        'submission_id', v_existing_sub.id,
        'organization_id', v_existing_sub.organization_id,
        'reference_number', v_existing_sub.reference_number,
        'status', v_existing_sub.status,
        'approval_instance_id', v_approval_instance_id,
        'stage_instance_id', v_stage_instance_id,
        'idempotent_replay', true
      );
    END IF;

    RAISE EXCEPTION 'IDEMPOTENCY_STATE_ERROR: Failed to resolve public submission idempotency record.';
  END IF;

  -- 2. Persist submission detail rows within the same transaction
  IF p_detail_rows IS NOT NULL AND jsonb_typeof(p_detail_rows) = 'array' THEN
    v_detail_row_count := jsonb_array_length(p_detail_rows);
    FOR v_row IN SELECT * FROM jsonb_array_elements(p_detail_rows)
    LOOP
      INSERT INTO public.submission_detail_rows (
        organization_id,
        submission_id,
        tab_id,
        row_order,
        data_jsonb,
        created_by,
        created_at,
        updated_at
      ) VALUES (
        v_form.organization_id,
        v_submission_id,
        v_row->>'tab_id',
        COALESCE((v_row->>'row_order')::integer, 0),
        COALESCE(v_row->'data_jsonb', '{}'::jsonb),
        NULL,
        v_now,
        v_now
      );
    END LOOP;
  END IF;

  -- 3. Persist initial approval instance + stage within the same transaction when triggered
  IF p_first_step_id IS NOT NULL THEN
    v_first_stage_label := COALESCE(NULLIF(btrim(COALESCE(p_first_stage_name, '')), ''), 'Approval Stage');

    INSERT INTO public.approval_instances (
      organization_id,
      submission_id,
      form_version_id,
      workflow_id,
      status,
      current_stage_order,
      current_step_id,
      cycle_number,
      started_at,
      created_at
    ) VALUES (
      v_form.organization_id,
      v_submission_id,
      v_version.id,
      p_workflow_id,
      'active',
      0,
      p_first_step_id,
      1,
      v_now,
      v_now
    )
    RETURNING id INTO v_approval_instance_id;

    INSERT INTO public.approval_stage_instances (
      organization_id,
      approval_instance_id,
      stage_definition_id,
      stage_order,
      assignee_index,
      stage_name,
      status,
      assigned_approver_id,
      assigned_role_key,
      started_at,
      created_at
    ) VALUES (
      v_form.organization_id,
      v_approval_instance_id,
      p_first_step_id,
      0,
      COALESCE(p_first_assignee_index, 0),
      v_first_stage_label,
      'active',
      p_first_assigned_approver_id,
      p_first_assigned_role_key,
      v_now,
      v_now
    )
    RETURNING id INTO v_stage_instance_id;
  END IF;

  -- 4. Atomically record public_anonymous audit events (actor_id = NULL, distinguishable from system)
  v_sub_metadata := public.internal_sanitize_audit_metadata(
    jsonb_build_object(
      'form_id', v_form.id,
      'form_version_id', v_version.id,
      'status', p_status,
      'has_reference_number', (nullif(btrim(COALESCE(p_reference_number, '')), '') IS NOT NULL),
      'detail_row_count', v_detail_row_count,
      'approval_instance_id', v_approval_instance_id
    ),
    0
  );

  INSERT INTO public.audit_logs (
    organization_id,
    actor_id,
    actor_email,
    actor_role,
    actor_display_name,
    event_type,
    entity_type,
    entity_id,
    action,
    metadata,
    created_at
  ) VALUES (
    v_form.organization_id,
    NULL,
    'anonymous@public',
    'public_anonymous',
    'Public Submitter',
    'submission.public_submitted',
    'form_submission',
    v_submission_id,
    'submit_public_form',
    v_sub_metadata,
    v_now
  );

  IF v_approval_instance_id IS NOT NULL THEN
    v_wf_metadata := public.internal_sanitize_audit_metadata(
      jsonb_build_object(
        'submission_id', v_submission_id,
        'form_id', v_form.id,
        'form_version_id', v_version.id,
        'workflow_id', p_workflow_id,
        'cycle_number', 1,
        'stage_instance_id', v_stage_instance_id,
        'step_id', p_first_step_id,
        'stage_name', v_first_stage_label,
        'assignee_index', COALESCE(p_first_assignee_index, 0),
        'assigned_approver_id', p_first_assigned_approver_id,
        'assigned_role_key', p_first_assigned_role_key
      ),
      0
    );

    INSERT INTO public.audit_logs (
      organization_id,
      actor_id,
      actor_email,
      actor_role,
      actor_display_name,
      event_type,
      entity_type,
      entity_id,
      action,
      metadata,
      created_at
    ) VALUES (
      v_form.organization_id,
      NULL,
      'anonymous@public',
      'public_anonymous',
      'Public Submitter',
      'workflow.started',
      'approval_instance',
      v_approval_instance_id,
      'start_workflow',
      v_wf_metadata,
      v_now
    );
  END IF;

  RETURN jsonb_build_object(
    'submission_id', v_submission_id,
    'organization_id', v_form.organization_id,
    'reference_number', p_reference_number,
    'status', p_status,
    'approval_instance_id', v_approval_instance_id,
    'stage_instance_id', v_stage_instance_id,
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_submission(
  uuid, uuid, text, text, jsonb, jsonb, text, text, text, integer, uuid, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_public_submission(
  uuid, uuid, text, text, jsonb, jsonb, text, text, text, integer, uuid, text, text
) TO service_role;
