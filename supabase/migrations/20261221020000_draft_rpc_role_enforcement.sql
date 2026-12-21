-- Enforce form create roles at the database RPC boundary.
CREATE OR REPLACE FUNCTION public.save_form_submission_draft(
  p_organization_id uuid, p_form_id uuid, p_form_version_id uuid,
  p_draft_id uuid, p_data_jsonb jsonb, p_detail_rows jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user uuid := auth.uid(); v_id uuid; v_row jsonb; v_existing public.form_submissions%ROWTYPE;
BEGIN
  IF v_user IS NULL OR NOT public.is_organization_member(p_organization_id) THEN
    RAISE EXCEPTION 'DRAFT_FORBIDDEN: Active membership required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.form_versions v
    JOIN public.organization_memberships m ON m.organization_id = v.organization_id
      AND m.user_id = v_user AND m.status = 'active'
    WHERE v.id = p_form_version_id AND v.form_id = p_form_id
      AND v.organization_id = p_organization_id
      AND COALESCE(v.schema_jsonb->'permissions'->'createRoles',
        '["super_admin","business_admin","manager","employee"]'::jsonb) ? m.role_key) THEN
    RAISE EXCEPTION 'DRAFT_FORBIDDEN: Role cannot create this form';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.form_versions v JOIN public.forms f ON f.id = v.form_id
    WHERE v.id = p_form_version_id AND v.form_id = p_form_id
      AND v.organization_id = p_organization_id AND f.organization_id = p_organization_id
      AND v.status = 'published' AND f.archived_at IS NULL) THEN
    RAISE EXCEPTION 'DRAFT_INVALID: Published form version is unavailable';
  END IF;
  IF jsonb_typeof(p_data_jsonb) <> 'object' OR jsonb_typeof(p_detail_rows) <> 'array'
    OR jsonb_array_length(p_detail_rows) > 500 THEN
    RAISE EXCEPTION 'DRAFT_INVALID: Invalid draft content';
  END IF;
  IF p_draft_id IS NULL THEN
    INSERT INTO public.form_submissions(organization_id, form_id, form_version_id, status,
      data_jsonb, created_by, submitted_by, submitted_at)
      VALUES (p_organization_id, p_form_id, p_form_version_id, 'draft',
        p_data_jsonb, v_user, NULL, NULL) RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v_existing FROM public.form_submissions WHERE id = p_draft_id
      AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND OR v_existing.status <> 'draft' OR v_existing.created_by IS DISTINCT FROM v_user
      OR v_existing.form_id <> p_form_id OR v_existing.form_version_id <> p_form_version_id THEN
      RAISE EXCEPTION 'DRAFT_FORBIDDEN: Draft is unavailable or no longer editable';
    END IF;
    v_id := p_draft_id;
    UPDATE public.form_submissions SET data_jsonb = p_data_jsonb, updated_at = now()
      WHERE id = v_id AND organization_id = p_organization_id;
    DELETE FROM public.submission_detail_rows WHERE organization_id = p_organization_id AND submission_id = v_id;
  END IF;
  FOR v_row IN SELECT * FROM jsonb_array_elements(p_detail_rows) LOOP
    INSERT INTO public.submission_detail_rows(organization_id, submission_id, tab_id,
      row_order, data_jsonb, created_by)
      VALUES (p_organization_id, v_id, v_row->>'tab_id',
        (v_row->>'row_order')::integer, v_row->'data_jsonb', v_user);
  END LOOP;
  PERFORM public.internal_record_audit_event(p_organization_id, 'submission.draft_saved',
    'form_submission', v_id, 'save_draft', jsonb_build_object('detail_rows', jsonb_array_length(p_detail_rows)));
  RETURN v_id;
END;
$$;
