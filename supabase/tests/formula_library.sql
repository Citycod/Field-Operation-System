\set ON_ERROR_STOP on
SET ROLE service_role;
RESET request.jwt.claim.sub;

SELECT public.create_formula_with_draft(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-0000-4000-8000-000000000001',
  'aaaaaaaa-0000-4000-8000-000000000011',
  'Percentage', 'Rate is an input',
  '{"id":"aaaaaaaa-0000-4000-8000-000000000011","formulaId":"aaaaaaaa-0000-4000-8000-000000000001","version":1,"engineVersion":"expression-v2","expression":"amount*rate/100","parameters":[],"dependencies":[],"output":{"type":"decimal","policy":{}},"contentHash":"test-hash"}'::jsonb
);

DO $$ BEGIN
  IF (SELECT count(*) FROM public.formula_versions WHERE organization_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 1 THEN
    RAISE EXCEPTION 'Atomic create did not persist the draft';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE event_type = 'formula.created') <> 1 THEN
    RAISE EXCEPTION 'Formula creation audit was not recorded';
  END IF;
END $$;

DO $$ BEGIN
  PERFORM set_config('test.audit_fail', 'on', true);
  BEGIN
    UPDATE public.formula_definitions SET name = 'Must roll back',
      updated_by = '11111111-1111-4111-8111-111111111111'
      WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Audit failure did not roll back metadata change';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Audit failure did not roll back metadata change' THEN RAISE; END IF;
  END;
  IF (SELECT name FROM public.formula_definitions WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001') <> 'Percentage' THEN
    RAISE EXCEPTION 'Formula metadata changed despite failed audit';
  END IF;
END $$;

UPDATE public.formula_versions SET status = 'published', published_by = '11111111-1111-4111-8111-111111111111'
WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.audit_logs WHERE event_type = 'formula.published') <> 1 THEN
    RAISE EXCEPTION 'Formula publication audit was not recorded';
  END IF;
  IF (SELECT published_by FROM public.formula_versions WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011')
     IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::uuid THEN
    RAISE EXCEPTION 'Published actor must come from auth.uid';
  END IF;
  BEGIN
    UPDATE public.formula_versions SET snapshot_jsonb = jsonb_set(snapshot_jsonb,'{expression}','"forged"')
    WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
    RAISE EXCEPTION 'Published snapshot was mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Published snapshot was mutable' THEN RAISE; END IF;
  END;
END $$;

SET ROLE authenticated;
SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
DO $$ BEGIN
  BEGIN
    UPDATE public.formula_versions SET snapshot_jsonb = jsonb_set(snapshot_jsonb,'{expression}','"direct write"')
    WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
    RAISE EXCEPTION 'Direct authenticated formula write was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

INSERT INTO public.form_versions(id,organization_id,status,schema_jsonb)
SELECT 'aaaaaaaa-0000-4000-8000-000000000101', organization_id, 'draft',
  jsonb_build_object('formulaPins',jsonb_build_array(jsonb_build_object('rootVersionId',id,'versions',jsonb_build_array(snapshot_jsonb))),
    'header',jsonb_build_object('sections',jsonb_build_array(jsonb_build_object('fields',jsonb_build_array(jsonb_build_object('calculationConfig',jsonb_build_object('execution',jsonb_build_object('language','reusable','formulaVersionId',id))))))))
FROM public.formula_versions WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
UPDATE public.form_versions SET status = 'published' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000101';

SET request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.formula_definitions) <> 0 THEN RAISE EXCEPTION 'Manager saw ungranted formula'; END IF;
END $$;
SET ROLE service_role;
RESET request.jwt.claim.sub;
INSERT INTO public.formula_access(organization_id,formula_id,role_key,granted_by)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','manager','11111111-1111-4111-8111-111111111111');
DO $$ BEGIN
  IF (SELECT count(*) FROM public.audit_logs WHERE event_type = 'formula.access_granted') <> 1 THEN
    RAISE EXCEPTION 'Formula access grant audit was not recorded';
  END IF;
  PERFORM set_config('test.audit_fail', 'on', true);
  BEGIN
    PERFORM public.revoke_formula_role_access(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'aaaaaaaa-0000-4000-8000-000000000001', 'manager',
      '11111111-1111-4111-8111-111111111111');
    RAISE EXCEPTION 'Audit failure did not roll back access removal';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Audit failure did not roll back access removal' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.formula_access WHERE formula_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND role_key = 'manager') THEN
    RAISE EXCEPTION 'Access grant removed despite failed audit';
  END IF;
END $$;
SET ROLE authenticated;
SET request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.formula_definitions) <> 1 OR
     (SELECT count(*) FROM public.formula_versions) <> 1 THEN
    RAISE EXCEPTION 'Granted manager could not read the published formula';
  END IF;
  IF EXISTS (SELECT 1 FROM public.formula_definitions WHERE organization_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') THEN
    RAISE EXCEPTION 'Cross-tenant formula read';
  END IF;
END $$;
SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';

INSERT INTO public.form_versions(id,organization_id,status,schema_jsonb)
SELECT 'aaaaaaaa-0000-4000-8000-000000000102', organization_id, 'draft',
  jsonb_build_object('formulaPins',jsonb_build_array(jsonb_build_object('rootVersionId',id,'versions',jsonb_build_array(jsonb_set(snapshot_jsonb,'{expression}','"forged"')))),
    'header',jsonb_build_object('sections',jsonb_build_array(jsonb_build_object('fields',jsonb_build_array(jsonb_build_object('calculationConfig',jsonb_build_object('execution',jsonb_build_object('language','reusable','formulaVersionId',id))))))))
FROM public.formula_versions WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
DO $$ BEGIN
  BEGIN
    UPDATE public.form_versions SET status = 'published' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000102';
    RAISE EXCEPTION 'Forged form pin was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Forged form pin was accepted' THEN RAISE; END IF;
  END;
END $$;

SET ROLE service_role;
RESET request.jwt.claim.sub;
UPDATE public.formula_versions SET status = 'archived', archived_by = '11111111-1111-4111-8111-111111111111' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
SET ROLE authenticated;
SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
DO $$ BEGIN
  BEGIN
    UPDATE public.form_versions SET status = 'published' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000102';
    RAISE EXCEPTION 'Archived version was selected for new publication';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Archived version was selected for new publication' THEN RAISE; END IF;
  END;
END $$;

SET ROLE service_role;
RESET request.jwt.claim.sub;
UPDATE public.formula_versions SET revoked_at = now(), revoked_by = '11111111-1111-4111-8111-111111111111', revoke_reason = 'Unsafe rule'
WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
DO $$ BEGIN
  IF (SELECT revoked_by FROM public.formula_versions WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011')
     IS DISTINCT FROM '11111111-1111-4111-8111-111111111111'::uuid THEN RAISE EXCEPTION 'Revocation actor was not set'; END IF;
END $$;

SET ROLE authenticated;
SET request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
DO $$ BEGIN
  BEGIN
    INSERT INTO public.formula_definitions(organization_id,name,created_by)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Forbidden','22222222-2222-4222-8222-222222222222');
    RAISE EXCEPTION 'Manager created formula';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    IF SQLERRM = 'Manager created formula' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
SELECT 'formula migration assertions passed' AS result;
