-- Migration: 20261128000000_phase9_audit_log_coverage.sql
-- Description: Phase 9.1 — Audit Log Coverage Hardening (Stage 1)
--   1. Adds entity lookup index on public.audit_logs(organization_id, entity_type, entity_id, created_at DESC)
--   2. Adds atomic audit logging to publish_form_version, create_business_workspace,
--      resolve_legacy_organization_profile, and resend_organization_invitation
--   3. Enriches workflow/submission/approval metadata and adds workflow lifecycle transitions
--      in create_authenticated_submission, resubmit_returned_submission, and decide_approval_stage
--   4. Installs hardened server_record_audit_event (service_role only) with strict actor
--      attribution, membership validation, public_anonymous vs system separation, and metadata minimization

-- -----------------------------------------------------------------------------
-- 1. ENTITY LOOKUP INDEX ON public.audit_logs
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_entity_created
  ON public.audit_logs (organization_id, entity_type, entity_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. ATOMIC PUBLISH FORM VERSION WITH AUDIT LOGGING
-- -----------------------------------------------------------------------------
-- Uses SECURITY DEFINER so it can invoke internal_record_audit_event atomically
-- while preserving strict auth.uid(), active membership, super_admin/business_admin role,
-- non-archived form check, and FOR UPDATE serialization.
CREATE OR REPLACE FUNCTION public.publish_form_version(
  p_form_id uuid,
  p_version_id uuid,
  p_change_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_version_number integer;
  v_has_change_note boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'publish_form_version requires an authenticated user context';
  END IF;

  -- Serialize publication for this form and enforce active org + membership + admin role.
  SELECT organization_id INTO v_org_id
  FROM public.forms
  WHERE id = p_form_id
    AND archived_at IS NULL
    AND public.is_organization_member(organization_id)
    AND public.get_organization_role(organization_id) IN ('super_admin', 'business_admin')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Form not found or publishing not authorized';
  END IF;

  -- Atomically update status, audit timestamps, publisher, and optional change_note
  -- with explicit form_id, version_id, status, and organization_id scoping.
  UPDATE public.form_versions
  SET status = 'published',
      published_by = v_user_id,
      published_at = now(),
      change_note = COALESCE(p_change_note, change_note)
  WHERE id = p_version_id
    AND form_id = p_form_id
    AND organization_id = v_org_id
    AND status = 'draft'
  RETURNING
    version_number,
    (nullif(btrim(COALESCE(change_note, '')), '') IS NOT NULL)
  INTO v_version_number, v_has_change_note;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Version is not a valid draft for this form';
  END IF;

  -- Atomically update form pointers
  UPDATE public.forms
  SET current_published_version_id = p_version_id,
      current_draft_version_id = NULL,
      updated_at = now()
  WHERE id = p_form_id
    AND organization_id = v_org_id;

  PERFORM public.internal_record_audit_event(
    v_org_id,
    'form.version_published',
    'form_version',
    p_version_id,
    'publish_version',
    jsonb_build_object(
      'form_id', p_form_id,
      'version_number', v_version_number,
      'has_change_note', v_has_change_note
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_form_version(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.publish_form_version(uuid, uuid, text) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. ATOMIC WORKSPACE PROVISIONING WITH AUDIT LOGGING
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_business_workspace(
  p_name TEXT,
  p_slug TEXT,
  p_profile JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_name TEXT;
  v_clean_slug TEXT;
  v_org_id UUID;
  v_mem_id UUID;
  v_created_at TIMESTAMPTZ := now();
  v_profile JSONB := COALESCE(p_profile, '{}'::jsonb);
BEGIN
  -- 1. Identity Verification
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to provision a business workspace';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_user_id AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Active user profile required to provision a business workspace';
  END IF;

  -- 2. Validation & Normalization
  v_clean_name := btrim(p_name);
  IF v_clean_name IS NULL OR length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'Business name must be at least 2 characters';
  END IF;
  IF length(v_clean_name) > 100 THEN
    RAISE EXCEPTION 'Business name must not exceed 100 characters';
  END IF;

  v_clean_slug := lower(btrim(p_slug));
  IF v_clean_slug !~ '^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$' THEN
    RAISE EXCEPTION 'Invalid business slug format. Use 2-50 lowercase alphanumeric characters and hyphens.';
  END IF;

  IF v_clean_slug IN ('admin', 'api', 'app', 'auth', 'dashboard', 'dev', 'login', 'onboarding', 'platform', 'public', 'system') THEN
    RAISE EXCEPTION 'The requested business slug is reserved';
  END IF;

  -- 3. Atomically Insert Organization
  BEGIN
    INSERT INTO public.organizations (name, slug, status, created_at, updated_at)
    VALUES (v_clean_name, v_clean_slug, 'active', v_created_at, v_created_at)
    RETURNING id INTO v_org_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Business identifier (slug) "%" is already in use', v_clean_slug;
  END;

  -- 4. Atomically Insert Initial Business Admin Membership
  INSERT INTO public.organization_memberships (
    organization_id,
    user_id,
    role_key,
    status,
    created_at,
    updated_at
  )
  VALUES (
    v_org_id,
    v_user_id,
    'business_admin',
    'active',
    v_created_at,
    v_created_at
  )
  RETURNING id INTO v_mem_id;

  -- 5. Atomically Insert Initial Organization Profile
  PERFORM set_config('app.authorized_onboarding_context', 'workspace_provisioning', true);

  INSERT INTO public.organization_profiles (
    organization_id,
    business_email,
    business_phone,
    industry,
    address_line_1,
    address_line_2,
    city,
    state_region,
    postal_code,
    country_code,
    website,
    logo_path,
    timezone,
    currency_code,
    date_format,
    settings_jsonb,
    requires_onboarding,
    onboarding_completed,
    onboarding_step,
    onboarding_status,
    onboarding_completed_at,
    created_at,
    updated_at
  )
  VALUES (
    v_org_id,
    nullif(btrim(v_profile->>'business_email'), ''),
    nullif(btrim(v_profile->>'business_phone'), ''),
    nullif(btrim(v_profile->>'industry'), ''),
    nullif(btrim(v_profile->>'address_line_1'), ''),
    nullif(btrim(v_profile->>'address_line_2'), ''),
    nullif(btrim(v_profile->>'city'), ''),
    nullif(btrim(v_profile->>'state_region'), ''),
    nullif(btrim(v_profile->>'postal_code'), ''),
    nullif(btrim(v_profile->>'country_code'), ''),
    nullif(btrim(v_profile->>'website'), ''),
    nullif(btrim(v_profile->>'logo_path'), ''),
    COALESCE(nullif(btrim(v_profile->>'timezone'), ''), 'UTC'),
    COALESCE(nullif(btrim(v_profile->>'currency_code'), ''), 'USD'),
    COALESCE(nullif(btrim(v_profile->>'date_format'), ''), 'YYYY-MM-DD'),
    COALESCE(v_profile->'settings', '{}'::jsonb),
    true,
    false,
    'profile',
    'not_started',
    NULL,
    v_created_at,
    v_created_at
  );

  PERFORM set_config('app.authorized_onboarding_context', '', true);

  -- 6. Atomic Audit Event (minimized metadata — no profile PII/settings)
  PERFORM public.internal_record_audit_event(
    v_org_id,
    'organization.created',
    'organization',
    v_org_id,
    'create_workspace',
    jsonb_build_object(
      'slug', v_clean_slug,
      'membership_id', v_mem_id,
      'assigned_role', 'business_admin'
    )
  );

  RETURN jsonb_build_object(
    'organization_id', v_org_id,
    'name', v_clean_name,
    'slug', v_clean_slug,
    'status', 'active',
    'membership_id', v_mem_id,
    'role_key', 'business_admin',
    'requires_onboarding', true,
    'onboarding_status', 'not_started',
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_business_workspace(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_business_workspace(TEXT, TEXT, JSONB) TO authenticated;

-- -----------------------------------------------------------------------------
-- 4. ATOMIC LEGACY PROFILE RESOLUTION WITH AUDIT LOGGING
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_legacy_organization_profile(
  p_organization_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_status TEXT;
  v_profile RECORD;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Lock Level 1: Organization
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations WHERE id = p_organization_id AND status = 'active' FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Active organization not found';
  END IF;

  -- Lock Level 2: Caller Membership
  SELECT role_key, status INTO v_caller_role, v_caller_status
  FROM public.organization_memberships
  WHERE organization_id = p_organization_id AND user_id = v_user_id
  FOR SHARE;

  IF NOT FOUND OR v_caller_status <> 'active' OR v_caller_role NOT IN ('super_admin', 'business_admin') THEN
    RAISE EXCEPTION 'Unauthorized: Administrator access required';
  END IF;

  -- Lock Level 6: Profile
  SELECT organization_id, requires_onboarding, onboarding_completed, onboarding_status
  INTO v_profile
  FROM public.organization_profiles
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization profile not found';
  END IF;

  -- No state change -> no duplicate audit event
  IF v_profile.onboarding_status = 'completed' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_resolved', true,
      'organization_id', p_organization_id,
      'onboarding_status', 'completed'
    );
  END IF;

  PERFORM set_config('app.authorized_onboarding_context', 'legacy_resolution', true);

  UPDATE public.organization_profiles
  SET
    onboarding_status = 'completed',
    updated_at = v_now
  WHERE organization_id = p_organization_id;

  PERFORM set_config('app.authorized_onboarding_context', '', true);

  PERFORM public.internal_record_audit_event(
    p_organization_id,
    'organization.legacy_profile_resolved',
    'organization',
    p_organization_id,
    'resolve_legacy_profile',
    jsonb_build_object(
      'previous_status', v_profile.onboarding_status,
      'onboarding_status', 'completed'
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'organization_id', p_organization_id,
    'onboarding_status', 'completed',
    'resolved_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_legacy_organization_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_legacy_organization_profile(UUID) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. ATOMIC INVITATION RESEND WITH MINIMIZED AUDIT LOGGING
-- -----------------------------------------------------------------------------
-- Records invitation resend without storing raw token, token_hash, or full email.
CREATE OR REPLACE FUNCTION public.resend_organization_invitation(
  p_invitation_id UUID,
  p_organization_id UUID,
  p_new_token_hash TEXT,
  p_new_expires_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_caller_role TEXT;
  v_caller_status TEXT;
  v_invitation RECORD;
  v_expires_at TIMESTAMPTZ;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_new_token_hash IS NULL OR length(p_new_token_hash) <> 64 OR p_new_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid token hash format';
  END IF;

  v_expires_at := COALESCE(p_new_expires_at, v_now + INTERVAL '7 days');
  IF v_expires_at <= v_now THEN
    RAISE EXCEPTION 'Expiration must be in the future';
  END IF;

  -- Lock Level 1: Organization FOR SHARE
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations WHERE id = p_organization_id AND status = 'active' FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Active organization not found';
  END IF;

  -- Lock Level 2: Caller Membership FOR SHARE
  SELECT role_key, status INTO v_caller_role, v_caller_status
  FROM public.organization_memberships
  WHERE organization_id = p_organization_id AND user_id = v_user_id
  FOR SHARE;

  IF NOT FOUND OR v_caller_status <> 'active' OR v_caller_role NOT IN ('super_admin', 'business_admin') THEN
    RAISE EXCEPTION 'Unauthorized: Administrator access required';
  END IF;

  -- Lock Level 4: Invitation FOR UPDATE
  SELECT id, status INTO v_invitation
  FROM public.organization_invitations
  WHERE id = p_invitation_id AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found';
  END IF;

  IF v_invitation.status NOT IN ('pending', 'expired') THEN
    RAISE EXCEPTION 'Only pending or expired invitations can be resent';
  END IF;

  UPDATE public.organization_invitations
  SET
    token_hash = p_new_token_hash,
    expires_at = v_expires_at,
    status = 'pending',
    updated_at = v_now
  WHERE id = p_invitation_id;

  PERFORM public.internal_record_audit_event(
    p_organization_id,
    'invitation.resent',
    'organization_invitation',
    p_invitation_id,
    'resend_invitation',
    jsonb_build_object(
      'invitation_id', p_invitation_id,
      'previous_status', v_invitation.status,
      'expires_at', v_expires_at
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'invitation_id', p_invitation_id,
    'status', 'pending',
    'expires_at', v_expires_at,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resend_organization_invitation(UUID, UUID, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resend_organization_invitation(UUID, UUID, TEXT, TIMESTAMPTZ) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. WORKFLOW & APPROVAL AUDIT METADATA ENRICHMENT
-- -----------------------------------------------------------------------------

-- 6.1 Enrich decide_approval_stage with stage transition & workflow completion events
CREATE OR REPLACE FUNCTION public.decide_approval_stage(
  p_organization_id uuid,
  p_stage_instance_id uuid,
  p_decision text,
  p_comment text DEFAULT NULL,
  p_next_step_id text DEFAULT NULL,
  p_next_stage_name text DEFAULT NULL,
  p_next_assignee_index integer DEFAULT 0,
  p_next_assigned_approver_id uuid DEFAULT NULL,
  p_next_assigned_role_key text DEFAULT NULL,
  p_terminal_submission_status text DEFAULT NULL,
  p_updated_fields_jsonb jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_role text;
  v_stage public.approval_stage_instances%ROWTYPE;
  v_instance public.approval_instances%ROWTYPE;
  v_submission public.form_submissions%ROWTYPE;
  v_now timestamptz := now();
  v_decision_id uuid;
  v_next_stage_id uuid;
  v_next_stage_order integer;
  v_next_stage_label text;
  v_instance_status text;
  v_submission_status text;
  v_next_data_jsonb jsonb;
  v_updated_field_keys text[];
  v_has_comment boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Sign in is required to decide an approval stage.';
  END IF;

  IF p_organization_id IS NULL OR p_stage_instance_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_REQUEST: Organization ID and stage instance ID are required.';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected', 'returned') THEN
    RAISE EXCEPTION 'INVALID_DECISION: Decision must be approved, rejected, or returned.';
  END IF;

  SELECT m.role_key INTO v_user_role
  FROM public.organization_memberships m
  JOIN public.organizations o ON o.id = m.organization_id
  WHERE m.organization_id = p_organization_id
    AND m.user_id = v_user_id
    AND m.status = 'active'
    AND o.status = 'active';

  IF v_user_role IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: User is not an active member of this organization.';
  END IF;

  SELECT * INTO v_stage
  FROM public.approval_stage_instances
  WHERE id = p_stage_instance_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_STAGE_NOT_FOUND: Approval stage instance not found in organization.';
  END IF;

  IF v_stage.status <> 'active' THEN
    RAISE EXCEPTION 'APPROVAL_STAGE_ALREADY_DECIDED: This approval stage has already been decided (%).', v_stage.status;
  END IF;

  SELECT * INTO v_instance
  FROM public.approval_instances
  WHERE id = v_stage.approval_instance_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_INSTANCE_NOT_FOUND: Approval instance not found.';
  END IF;

  IF v_instance.status <> 'active' THEN
    RAISE EXCEPTION 'APPROVAL_INSTANCE_NOT_ACTIVE: Approval workflow is no longer active (%).', v_instance.status;
  END IF;

  SELECT * INTO v_submission
  FROM public.form_submissions
  WHERE id = v_instance.submission_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBMISSION_NOT_FOUND: Associated submission not found.';
  END IF;

  IF v_submission.status IN ('approved', 'rejected', 'archived', 'completed') THEN
    RAISE EXCEPTION 'SUBMISSION_ALREADY_TERMINAL: Submission is already in terminal status (%).', v_submission.status;
  END IF;

  IF v_stage.assigned_approver_id IS NOT NULL THEN
    IF v_stage.assigned_approver_id <> v_user_id THEN
      RAISE EXCEPTION 'UNAUTHORIZED: You are not the assigned approver for this stage.';
    END IF;
  ELSIF v_stage.assigned_role_key IS NOT NULL THEN
    IF v_stage.assigned_role_key <> v_user_role THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Your role (%) is not assigned to this approval stage (%).', v_user_role, v_stage.assigned_role_key;
    END IF;
  ELSE
    RAISE EXCEPTION 'UNAUTHORIZED: Approval stage has no valid assignee configured.';
  END IF;

  INSERT INTO public.approval_decisions (
    organization_id,
    stage_instance_id,
    approver_id,
    decision,
    comment,
    created_at
  ) VALUES (
    p_organization_id,
    v_stage.id,
    v_user_id,
    p_decision,
    NULLIF(btrim(COALESCE(p_comment, '')), ''),
    v_now
  )
  RETURNING id INTO v_decision_id;

  UPDATE public.approval_stage_instances
  SET status = p_decision,
      completed_at = v_now
  WHERE id = v_stage.id;

  v_next_data_jsonb := v_submission.data_jsonb;
  IF p_updated_fields_jsonb IS NOT NULL AND jsonb_typeof(p_updated_fields_jsonb) = 'object' THEN
    SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[])
    INTO v_updated_field_keys
    FROM jsonb_object_keys(p_updated_fields_jsonb) AS k;

    v_next_data_jsonb := jsonb_set(
      COALESCE(v_next_data_jsonb, '{}'::jsonb),
      '{fields}',
      COALESCE(v_next_data_jsonb->'fields', '{}'::jsonb) || p_updated_fields_jsonb,
      true
    );
  ELSE
    v_updated_field_keys := ARRAY[]::text[];
  END IF;

  IF p_next_step_id IS NOT NULL THEN
    v_next_stage_order := v_stage.stage_order + 1;
    v_next_stage_label := COALESCE(NULLIF(btrim(COALESCE(p_next_stage_name, '')), ''), 'Approval Stage');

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
      p_organization_id,
      v_instance.id,
      p_next_step_id,
      v_next_stage_order,
      COALESCE(p_next_assignee_index, 0),
      v_next_stage_label,
      'active',
      p_next_assigned_approver_id,
      p_next_assigned_role_key,
      v_now,
      v_now
    )
    RETURNING id INTO v_next_stage_id;

    UPDATE public.approval_instances
    SET current_stage_order = v_next_stage_order,
        current_step_id = p_next_step_id
    WHERE id = v_instance.id;

    v_instance_status := 'active';
    v_submission_status := 'pending_approval';

    UPDATE public.form_submissions
    SET status = v_submission_status,
        data_jsonb = v_next_data_jsonb,
        updated_at = v_now
    WHERE id = v_submission.id;
  ELSE
    v_instance_status := CASE p_decision
      WHEN 'returned' THEN 'returned'
      WHEN 'rejected' THEN 'rejected'
      ELSE 'approved'
    END;

    v_submission_status := COALESCE(NULLIF(btrim(COALESCE(p_terminal_submission_status, '')), ''), v_instance_status);

    UPDATE public.approval_instances
    SET status = v_instance_status,
        completed_at = v_now
    WHERE id = v_instance.id;

    UPDATE public.form_submissions
    SET status = v_submission_status,
        data_jsonb = v_next_data_jsonb,
        completed_at = CASE
          WHEN v_submission_status IN ('approved', 'rejected', 'completed', 'archived') THEN v_now
          ELSE completed_at
        END,
        updated_at = v_now
    WHERE id = v_submission.id;
  END IF;

  v_has_comment := (nullif(btrim(COALESCE(p_comment, '')), '') IS NOT NULL);

  -- Record approval decision audit event (no raw comment text or submission field values)
  PERFORM public.internal_record_audit_event(
    p_organization_id,
    'approval.' || p_decision,
    'form_submission',
    v_submission.id,
    'approval_stage_' || p_decision,
    jsonb_build_object(
      'approval_instance_id', v_instance.id,
      'cycle_number', v_instance.cycle_number,
      'stage_instance_id', v_stage.id,
      'stage_definition_id', v_stage.stage_definition_id,
      'stage_order', v_stage.stage_order,
      'assignee_index', v_stage.assignee_index,
      'stage_name', v_stage.stage_name,
      'decision_id', v_decision_id,
      'has_comment', v_has_comment,
      'updated_field_keys', to_jsonb(v_updated_field_keys),
      'previous_submission_status', v_submission.status,
      'submission_status', v_submission_status,
      'next_stage_instance_id', v_next_stage_id
    )
  );

  -- Record explicit workflow stage transition or workflow completion
  IF v_next_stage_id IS NOT NULL THEN
    PERFORM public.internal_record_audit_event(
      p_organization_id,
      'workflow.stage_transitioned',
      'approval_instance',
      v_instance.id,
      'transition_stage',
      jsonb_build_object(
        'submission_id', v_submission.id,
        'cycle_number', v_instance.cycle_number,
        'decision_id', v_decision_id,
        'from_stage_instance_id', v_stage.id,
        'from_step_id', v_stage.stage_definition_id,
        'from_stage_order', v_stage.stage_order,
        'to_stage_instance_id', v_next_stage_id,
        'to_step_id', p_next_step_id,
        'to_stage_order', v_next_stage_order,
        'to_stage_name', v_next_stage_label,
        'to_assignee_index', COALESCE(p_next_assignee_index, 0),
        'to_assigned_approver_id', p_next_assigned_approver_id,
        'to_assigned_role_key', p_next_assigned_role_key
      )
    );
  ELSE
    PERFORM public.internal_record_audit_event(
      p_organization_id,
      'workflow.completed',
      'approval_instance',
      v_instance.id,
      'workflow_' || v_instance_status,
      jsonb_build_object(
        'submission_id', v_submission.id,
        'cycle_number', v_instance.cycle_number,
        'decision_id', v_decision_id,
        'final_stage_instance_id', v_stage.id,
        'final_step_id', v_stage.stage_definition_id,
        'instance_status', v_instance_status,
        'submission_status', v_submission_status
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'decision_id', v_decision_id,
    'stage_instance_id', v_stage.id,
    'approval_instance_id', v_instance.id,
    'submission_id', v_submission.id,
    'submission_status', v_submission_status,
    'instance_status', v_instance_status,
    'next_stage_instance_id', v_next_stage_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.decide_approval_stage(
  uuid, uuid, text, text, text, text, integer, uuid, text, text, jsonb
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.decide_approval_stage(
  uuid, uuid, text, text, text, text, integer, uuid, text, text, jsonb
) TO authenticated;

-- 6.2 Enrich create_authenticated_submission with workflow.started event & minimized metadata
CREATE OR REPLACE FUNCTION public.create_authenticated_submission(
  p_organization_id uuid,
  p_form_id uuid,
  p_form_version_id uuid,
  p_reference_number text,
  p_status text,
  p_data_jsonb jsonb,
  p_detail_rows jsonb DEFAULT '[]'::jsonb,
  p_workflow_id text DEFAULT NULL,
  p_first_step_id text DEFAULT NULL,
  p_first_stage_name text DEFAULT NULL,
  p_first_assignee_index integer DEFAULT 0,
  p_first_assigned_approver_id uuid DEFAULT NULL,
  p_first_assigned_role_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_submission_id uuid := gen_random_uuid();
  v_approval_instance_id uuid;
  v_stage_instance_id uuid;
  v_first_stage_label text;
  v_detail_row_count integer := 0;
  v_row jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Sign in is required to submit a form.';
  END IF;

  IF NOT public.is_organization_member(p_organization_id) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: User is not an active member of this organization.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.form_versions fv
    JOIN public.forms f ON f.id = fv.form_id
    WHERE fv.id = p_form_version_id
      AND fv.form_id = p_form_id
      AND fv.organization_id = p_organization_id
      AND f.organization_id = p_organization_id
      AND fv.status = 'published'
  ) THEN
    RAISE EXCEPTION 'INVALID_FORM_VERSION: Published form version not found in organization.';
  END IF;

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
    created_at,
    updated_at,
    submitted_at,
    completed_at
  ) VALUES (
    v_submission_id,
    p_organization_id,
    p_form_id,
    p_form_version_id,
    p_reference_number,
    p_status,
    COALESCE(p_data_jsonb, '{}'::jsonb),
    v_user_id,
    v_user_id,
    v_now,
    v_now,
    v_now,
    CASE WHEN p_status IN ('approved', 'rejected', 'completed', 'archived') THEN v_now ELSE NULL END
  );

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
        p_organization_id,
        v_submission_id,
        v_row->>'tab_id',
        COALESCE((v_row->>'row_order')::integer, 0),
        COALESCE(v_row->'data_jsonb', '{}'::jsonb),
        v_user_id,
        v_now,
        v_now
      );
    END LOOP;
  END IF;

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
      p_organization_id,
      v_submission_id,
      p_form_version_id,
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
      p_organization_id,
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

  PERFORM public.internal_record_audit_event(
    p_organization_id,
    'submission.submitted',
    'form_submission',
    v_submission_id,
    'submit_form',
    jsonb_build_object(
      'form_id', p_form_id,
      'form_version_id', p_form_version_id,
      'status', p_status,
      'has_reference_number', (nullif(btrim(COALESCE(p_reference_number, '')), '') IS NOT NULL),
      'detail_row_count', v_detail_row_count,
      'approval_instance_id', v_approval_instance_id
    )
  );

  IF v_approval_instance_id IS NOT NULL THEN
    PERFORM public.internal_record_audit_event(
      p_organization_id,
      'workflow.started',
      'approval_instance',
      v_approval_instance_id,
      'start_workflow',
      jsonb_build_object(
        'submission_id', v_submission_id,
        'form_id', p_form_id,
        'form_version_id', p_form_version_id,
        'workflow_id', p_workflow_id,
        'cycle_number', 1,
        'stage_instance_id', v_stage_instance_id,
        'step_id', p_first_step_id,
        'stage_name', v_first_stage_label,
        'assignee_index', COALESCE(p_first_assignee_index, 0),
        'assigned_approver_id', p_first_assigned_approver_id,
        'assigned_role_key', p_first_assigned_role_key
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'submission_id', v_submission_id,
    'approval_instance_id', v_approval_instance_id,
    'stage_instance_id', v_stage_instance_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_authenticated_submission(
  uuid, uuid, uuid, text, text, jsonb, jsonb, text, text, text, integer, uuid, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_authenticated_submission(
  uuid, uuid, uuid, text, text, jsonb, jsonb, text, text, text, integer, uuid, text
) TO authenticated;

-- 6.3 Enrich resubmit_returned_submission with workflow.started event & minimized metadata
CREATE OR REPLACE FUNCTION public.resubmit_returned_submission(
  p_organization_id uuid,
  p_submission_id uuid,
  p_status text,
  p_data_jsonb jsonb,
  p_detail_rows jsonb DEFAULT '[]'::jsonb,
  p_workflow_id text DEFAULT NULL,
  p_first_step_id text DEFAULT NULL,
  p_first_stage_name text DEFAULT NULL,
  p_first_assignee_index integer DEFAULT 0,
  p_first_assigned_approver_id uuid DEFAULT NULL,
  p_first_assigned_role_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_submission public.form_submissions%ROWTYPE;
  v_next_cycle integer := 0;
  v_approval_instance_id uuid;
  v_stage_instance_id uuid;
  v_first_stage_label text;
  v_detail_row_count integer := 0;
  v_row jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED: Sign in is required to resubmit a form.';
  END IF;

  IF NOT public.is_organization_member(p_organization_id) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: User is not an active member of this organization.';
  END IF;

  SELECT * INTO v_submission
  FROM public.form_submissions
  WHERE id = p_submission_id
    AND organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBMISSION_NOT_FOUND: Submission not found in organization.';
  END IF;

  IF v_submission.status <> 'returned' THEN
    RAISE EXCEPTION 'SUBMISSION_NOT_RETURNED: Only returned submissions can be resubmitted (%).', v_submission.status;
  END IF;

  IF COALESCE(v_submission.submitted_by, v_submission.created_by) <> v_user_id THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Only the submission requester can resubmit a returned submission.';
  END IF;

  UPDATE public.form_submissions
  SET status = p_status,
      data_jsonb = COALESCE(p_data_jsonb, '{}'::jsonb),
      submitted_at = v_now,
      updated_at = v_now,
      completed_at = CASE WHEN p_status IN ('approved', 'rejected', 'completed', 'archived') THEN v_now ELSE NULL END
  WHERE id = v_submission.id;

  -- Soft-delete previous detail rows and insert updated ones
  UPDATE public.submission_detail_rows
  SET deleted_at = v_now,
      updated_at = v_now
  WHERE submission_id = v_submission.id
    AND organization_id = p_organization_id
    AND deleted_at IS NULL;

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
        p_organization_id,
        v_submission.id,
        v_row->>'tab_id',
        COALESCE((v_row->>'row_order')::integer, 0),
        COALESCE(v_row->'data_jsonb', '{}'::jsonb),
        v_user_id,
        v_now,
        v_now
      );
    END LOOP;
  END IF;

  IF p_first_step_id IS NOT NULL THEN
    v_first_stage_label := COALESCE(NULLIF(btrim(COALESCE(p_first_stage_name, '')), ''), 'Approval Stage');

    SELECT COALESCE(MAX(cycle_number), 0) + 1 INTO v_next_cycle
    FROM public.approval_instances
    WHERE submission_id = v_submission.id
      AND organization_id = p_organization_id;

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
      p_organization_id,
      v_submission.id,
      v_submission.form_version_id,
      p_workflow_id,
      'active',
      0,
      p_first_step_id,
      v_next_cycle,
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
      p_organization_id,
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
  ELSE
    SELECT COALESCE(MAX(cycle_number), 0) INTO v_next_cycle
    FROM public.approval_instances
    WHERE submission_id = v_submission.id
      AND organization_id = p_organization_id;
  END IF;

  PERFORM public.internal_record_audit_event(
    p_organization_id,
    'submission.resubmitted',
    'form_submission',
    v_submission.id,
    'resubmit_form',
    jsonb_build_object(
      'form_id', v_submission.form_id,
      'form_version_id', v_submission.form_version_id,
      'status', p_status,
      'detail_row_count', v_detail_row_count,
      'cycle_number', v_next_cycle,
      'approval_instance_id', v_approval_instance_id
    )
  );

  IF v_approval_instance_id IS NOT NULL THEN
    PERFORM public.internal_record_audit_event(
      p_organization_id,
      'workflow.started',
      'approval_instance',
      v_approval_instance_id,
      'restart_workflow',
      jsonb_build_object(
        'submission_id', v_submission.id,
        'form_id', v_submission.form_id,
        'form_version_id', v_submission.form_version_id,
        'workflow_id', p_workflow_id,
        'cycle_number', v_next_cycle,
        'stage_instance_id', v_stage_instance_id,
        'step_id', p_first_step_id,
        'stage_name', v_first_stage_label,
        'assignee_index', COALESCE(p_first_assignee_index, 0),
        'assigned_approver_id', p_first_assigned_approver_id,
        'assigned_role_key', p_first_assigned_role_key
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'submission_id', v_submission.id,
    'approval_instance_id', v_approval_instance_id,
    'stage_instance_id', v_stage_instance_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resubmit_returned_submission(
  uuid, uuid, text, jsonb, jsonb, text, text, text, integer, uuid, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.resubmit_returned_submission(
  uuid, uuid, text, jsonb, jsonb, text, text, text, integer, uuid, text
) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. HARDENED SERVER-ONLY AUDIT WRITER RPC (service_role ONLY)
-- -----------------------------------------------------------------------------
-- Recursively strips sensitive keys across nested JSONB objects and arrays.
CREATE OR REPLACE FUNCTION public.internal_sanitize_audit_metadata(
  p_value jsonb,
  p_depth integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text;
  v_result jsonb;
BEGIN
  IF p_value IS NULL THEN
    RETURN 'null'::jsonb;
  END IF;

  IF p_depth >= 6 THEN
    RETURN '"[TRUNCATED]"'::jsonb;
  END IF;

  v_type := jsonb_typeof(p_value);

  IF v_type = 'object' THEN
    SELECT COALESCE(
      jsonb_object_agg(
        k,
        public.internal_sanitize_audit_metadata(v, p_depth + 1)
      ),
      '{}'::jsonb
    )
    INTO v_result
    FROM jsonb_each(p_value) AS kv(k, v)
    WHERE lower(k) NOT IN (
      'password',
      'token',
      'raw_token',
      'token_hash',
      'secret',
      'api_key',
      'apikey',
      'authorization',
      'cookie',
      'schema_jsonb',
      'data_jsonb',
      'fields',
      'detail_rows',
      'notes',
      'comment',
      'change_note',
      'settings_jsonb',
      'email',
      'target_email',
      'csv'
    );
    RETURN v_result;
  ELSIF v_type = 'array' THEN
    SELECT COALESCE(
      jsonb_agg(
        public.internal_sanitize_audit_metadata(elem, p_depth + 1)
      ),
      '[]'::jsonb
    )
    INTO v_result
    FROM jsonb_array_elements(p_value) AS arr(elem);
    RETURN v_result;
  END IF;

  RETURN p_value;
END;
$$;

REVOKE ALL ON FUNCTION public.internal_sanitize_audit_metadata(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_sanitize_audit_metadata(jsonb, integer) TO service_role;

-- Validates actor attribution and organization membership so arbitrary identity
-- overrides cannot forge audit records. Distinguishes public_anonymous from system
-- and recursively strips sensitive payload keys from metadata.
CREATE OR REPLACE FUNCTION public.server_record_audit_event(
  p_organization_id uuid,
  p_actor_id uuid,
  p_actor_kind text,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_action text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_uid uuid := auth.uid();
  v_org_status text;
  v_actor_id uuid := NULL;
  v_actor_email text;
  v_actor_role text;
  v_actor_name text;
  v_clean_event_type text := nullif(btrim(COALESCE(p_event_type, '')), '');
  v_clean_entity_type text := nullif(btrim(COALESCE(p_entity_type, '')), '');
  v_clean_action text := nullif(btrim(COALESCE(p_action, '')), '');
  v_clean_metadata jsonb;
  v_audit_id uuid;
  v_now timestamptz := now();
BEGIN
  IF p_organization_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT: organization_id is required.';
  END IF;

  IF p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT: entity_id is required.';
  END IF;

  IF v_clean_event_type IS NULL OR v_clean_entity_type IS NULL OR v_clean_action IS NULL THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT: event_type, entity_type, and action are required.';
  END IF;

  IF p_actor_kind IS NULL OR p_actor_kind NOT IN ('authenticated_member', 'public_anonymous', 'system') THEN
    RAISE EXCEPTION 'INVALID_AUDIT_ACTOR: Unsupported actor kind (%).', COALESCE(p_actor_kind, 'null');
  END IF;

  -- Verify target organization exists and is active
  SELECT status INTO v_org_status
  FROM public.organizations
  WHERE id = p_organization_id;

  IF NOT FOUND OR v_org_status <> 'active' THEN
    RAISE EXCEPTION 'ORGANIZATION_INACTIVE: Target organization not found or inactive.';
  END IF;

  -- Validate actor attribution & authorization per actor_kind
  IF p_actor_kind = 'authenticated_member' THEN
    IF p_actor_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_AUDIT_ACTOR: actor_id is required for authenticated_member.';
    END IF;

    -- Prevent actor mismatch if invoked with a JWT context
    IF v_caller_uid IS NOT NULL AND v_caller_uid <> p_actor_id THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authenticated caller cannot attribute audit event to another user.';
    END IF;

    -- Block forging RPC-exclusive atomic events from the application writer
    IF v_clean_event_type IN (
      'form.version_published',
      'submission.submitted',
      'submission.public_submitted',
      'submission.resubmitted',
      'approval.approved',
      'approval.rejected',
      'approval.returned',
      'workflow.started',
      'workflow.stage_transitioned',
      'workflow.completed',
      'member.role_updated',
      'member.removed',
      'organization.created',
      'organization.status_changed',
      'organization.voluntarily_reactivated',
      'organization.onboarding_completed',
      'organization.legacy_profile_resolved',
      'invitation.created',
      'invitation.accepted',
      'invitation.revoked',
      'invitation.resent',
      'platform_admin.appointed',
      'platform_admin.revoked'
    ) THEN
      RAISE EXCEPTION 'INVALID_AUDIT_EVENT: Event type "%" must be recorded atomically by its database procedure.', v_clean_event_type;
    END IF;

    -- Enforce active membership in the target organization
    SELECT m.role_key INTO v_actor_role
    FROM public.organization_memberships m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_actor_id
      AND m.status = 'active';

    IF NOT FOUND OR v_actor_role IS NULL THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Actor % is not an active member of organization %.', p_actor_id, p_organization_id;
    END IF;

    v_actor_id := p_actor_id;

    SELECT COALESCE(email, 'unknown@internal') INTO v_actor_email
    FROM auth.users
    WHERE id = p_actor_id;

    v_actor_email := COALESCE(v_actor_email, 'unknown@internal');

    SELECT display_name INTO v_actor_name
    FROM public.profiles
    WHERE id = p_actor_id;

  ELSIF p_actor_kind = 'public_anonymous' THEN
    IF v_caller_uid IS NOT NULL THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authenticated user context cannot emit public_anonymous audit events.';
    END IF;

    IF p_actor_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_AUDIT_ACTOR: actor_id must be NULL for public_anonymous.';
    END IF;

    -- Restrict public_anonymous strictly to verified public submission / workflow start records
    IF v_clean_event_type NOT IN ('submission.public_submitted', 'workflow.started') THEN
      RAISE EXCEPTION 'INVALID_AUDIT_EVENT: Event type "%" is not permitted for public_anonymous.', v_clean_event_type;
    END IF;

    IF v_clean_event_type = 'submission.public_submitted' THEN
      IF v_clean_entity_type <> 'form_submission' OR NOT EXISTS (
        SELECT 1
        FROM public.form_submissions fs
        JOIN public.forms f ON f.id = fs.form_id
        WHERE fs.id = p_entity_id
          AND fs.organization_id = p_organization_id
          AND fs.created_by IS NULL
          AND fs.submitted_by IS NULL
          AND f.organization_id = p_organization_id
          AND f.is_public = true
      ) THEN
        RAISE EXCEPTION 'INVALID_AUDIT_ENTITY: Referenced public submission not found in organization.';
      END IF;
    ELSE
      IF v_clean_entity_type <> 'approval_instance' OR NOT EXISTS (
        SELECT 1
        FROM public.approval_instances ai
        JOIN public.form_submissions fs ON fs.id = ai.submission_id
        JOIN public.forms f ON f.id = fs.form_id
        WHERE ai.id = p_entity_id
          AND ai.organization_id = p_organization_id
          AND fs.organization_id = p_organization_id
          AND fs.created_by IS NULL
          AND fs.submitted_by IS NULL
          AND f.organization_id = p_organization_id
          AND f.is_public = true
      ) THEN
        RAISE EXCEPTION 'INVALID_AUDIT_ENTITY: Referenced public workflow instance not found in organization.';
      END IF;
    END IF;

    v_actor_id := NULL;
    v_actor_email := 'anonymous@public';
    v_actor_role := 'public_anonymous';
    v_actor_name := 'Public Submitter';

  ELSE -- p_actor_kind = 'system'
    IF v_caller_uid IS NOT NULL THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authenticated user context cannot emit system audit events.';
    END IF;

    IF p_actor_id IS NOT NULL THEN
      RAISE EXCEPTION 'INVALID_AUDIT_ACTOR: actor_id must be NULL for system.';
    END IF;

    IF v_clean_event_type IN (
      'form.version_published',
      'submission.submitted',
      'submission.public_submitted',
      'submission.resubmitted',
      'approval.approved',
      'approval.rejected',
      'approval.returned',
      'workflow.started',
      'workflow.stage_transitioned',
      'workflow.completed',
      'member.role_updated',
      'member.removed',
      'organization.created',
      'organization.status_changed',
      'organization.voluntarily_reactivated',
      'organization.onboarding_completed',
      'organization.legacy_profile_resolved',
      'invitation.created',
      'invitation.accepted',
      'invitation.revoked',
      'invitation.resent',
      'platform_admin.appointed',
      'platform_admin.revoked'
    ) THEN
      RAISE EXCEPTION 'INVALID_AUDIT_EVENT: Event type "%" cannot be emitted as system via server_record_audit_event.', v_clean_event_type;
    END IF;

    v_actor_id := NULL;
    v_actor_email := 'system@internal';
    v_actor_role := 'system';
    v_actor_name := 'System';
  END IF;

  -- Metadata minimization & recursive sanitization guard
  v_clean_metadata := COALESCE(p_metadata, '{}'::jsonb);
  IF jsonb_typeof(v_clean_metadata) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_AUDIT_EVENT: metadata must be a JSON object.';
  END IF;

  v_clean_metadata := public.internal_sanitize_audit_metadata(v_clean_metadata, 0);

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
    p_organization_id,
    v_actor_id,
    v_actor_email,
    v_actor_role,
    v_actor_name,
    v_clean_event_type,
    v_clean_entity_type,
    p_entity_id,
    v_clean_action,
    v_clean_metadata,
    v_now
  ) RETURNING id INTO v_audit_id;

  RETURN v_audit_id;
END;
$$;

REVOKE ALL ON FUNCTION public.server_record_audit_event(
  uuid, uuid, text, text, text, uuid, text, jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.server_record_audit_event(
  uuid, uuid, text, text, text, uuid, text, jsonb
) TO service_role;
