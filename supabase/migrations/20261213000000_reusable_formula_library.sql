-- Release A: tenant-owned, expression-only formula versions. Apply only after review.
-- Rollback is documented in docs/form-builder/17-REUSABLE-FORMULA-LIBRARY.md.
CREATE TABLE public.formula_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES auth.users(id),
  updated_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);

CREATE TABLE public.formula_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  formula_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  snapshot_jsonb jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  edited_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid REFERENCES auth.users(id),
  published_at timestamptz,
  archived_by uuid REFERENCES auth.users(id),
  archived_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id),
  revoked_at timestamptz,
  revoke_reason text,
  UNIQUE (organization_id, id),
  UNIQUE (formula_id, version_number),
  FOREIGN KEY (organization_id, formula_id)
    REFERENCES public.formula_definitions(organization_id, id) ON DELETE RESTRICT
);
CREATE INDEX formula_versions_org_formula_idx ON public.formula_versions(organization_id, formula_id, version_number DESC);
CREATE UNIQUE INDEX formula_one_draft_idx ON public.formula_versions(formula_id) WHERE status = 'draft';

CREATE TABLE public.formula_access (
  organization_id uuid NOT NULL,
  formula_id uuid NOT NULL,
  role_key text NOT NULL CHECK (role_key IN ('super_admin', 'business_admin', 'manager', 'employee')),
  granted_by uuid NOT NULL REFERENCES auth.users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (formula_id, role_key),
  FOREIGN KEY (organization_id, formula_id)
    REFERENCES public.formula_definitions(organization_id, id) ON DELETE CASCADE
);

-- Formula writes and their audit rows must share the same database transaction.
-- The service role is the only writer; actor ids are checked by server_record_audit_event.
CREATE FUNCTION public.audit_formula_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_action text;
  v_actor uuid;
  v_entity uuid;
  v_org uuid;
  v_metadata jsonb := '{}'::jsonb;
BEGIN
  IF TG_TABLE_NAME = 'formula_definitions' THEN
    IF TG_OP <> 'UPDATE' OR (NEW.name, NEW.description) IS NOT DISTINCT FROM (OLD.name, OLD.description) THEN RETURN NEW; END IF;
    v_action := 'edited_metadata'; v_actor := NEW.updated_by; v_entity := NEW.id; v_org := NEW.organization_id;
  ELSIF TG_TABLE_NAME = 'formula_versions' THEN
    v_entity := NEW.id; v_org := NEW.organization_id;
    IF TG_OP = 'INSERT' THEN
      v_action := CASE WHEN NEW.version_number = 1 THEN 'created' ELSE 'created_draft' END;
      v_actor := NEW.created_by;
    ELSIF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
      v_action := 'revoked'; v_actor := NEW.revoked_by; v_metadata := '{"has_reason":true}'::jsonb;
    ELSIF OLD.status = 'draft' AND NEW.status = 'published' THEN
      v_action := 'published'; v_actor := NEW.published_by;
    ELSIF OLD.status = 'published' AND NEW.status = 'archived' THEN
      v_action := 'archived'; v_actor := NEW.archived_by;
    ELSIF OLD.status = 'draft' AND NEW.status = 'draft' AND NEW.snapshot_jsonb IS DISTINCT FROM OLD.snapshot_jsonb THEN
      v_action := 'edited'; v_actor := NEW.edited_by;
    ELSE RETURN NEW;
    END IF;
  ELSIF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.granted_by IS DISTINCT FROM OLD.granted_by) THEN
    v_action := 'access_granted'; v_actor := NEW.granted_by; v_entity := NEW.formula_id;
    v_org := NEW.organization_id; v_metadata := jsonb_build_object('role', NEW.role_key);
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Formula audit actor is required'; END IF;
  PERFORM public.server_record_audit_event(v_org, v_actor, 'authenticated_member',
    'formula.' || v_action, 'formula_version', v_entity, v_action, v_metadata);
  RETURN NEW;
END;
$$;
CREATE TRIGGER audit_formula_definition AFTER UPDATE ON public.formula_definitions
FOR EACH ROW EXECUTE FUNCTION public.audit_formula_change();
CREATE TRIGGER audit_formula_version AFTER INSERT OR UPDATE ON public.formula_versions
FOR EACH ROW EXECUTE FUNCTION public.audit_formula_change();
CREATE TRIGGER audit_formula_access AFTER INSERT OR UPDATE ON public.formula_access
FOR EACH ROW EXECUTE FUNCTION public.audit_formula_change();

CREATE FUNCTION public.revoke_formula_role_access(p_organization_id uuid, p_formula_id uuid,
  p_role text, p_actor_id uuid) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.formula_access WHERE organization_id = p_organization_id
    AND formula_id = p_formula_id AND role_key = p_role;
  IF NOT FOUND THEN RAISE EXCEPTION 'Formula access grant not found'; END IF;
  PERFORM public.server_record_audit_event(p_organization_id, p_actor_id, 'authenticated_member',
    'formula.access_revoked', 'formula_version', p_formula_id, 'access_revoked',
    jsonb_build_object('role', p_role));
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_formula_role_access(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_formula_role_access(uuid,uuid,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.can_use_formula(p_org uuid, p_formula uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.get_organization_role(p_org) IN ('super_admin', 'business_admin')
    OR EXISTS (
      SELECT 1 FROM public.formula_access a
      WHERE a.organization_id = p_org AND a.formula_id = p_formula
        AND a.role_key = public.get_organization_role(p_org)
    );
$$;
REVOKE ALL ON FUNCTION public.can_use_formula(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_use_formula(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_formula_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_dep jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Formula versions cannot be deleted';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR
       NEW.formula_id IS DISTINCT FROM OLD.formula_id OR
       NEW.id IS DISTINCT FROM OLD.id OR
       NEW.version_number IS DISTINCT FROM OLD.version_number OR
       NEW.created_by IS DISTINCT FROM OLD.created_by OR
       NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Formula version identity is immutable';
    END IF;
    IF OLD.status <> 'draft' AND (
      NEW.organization_id IS DISTINCT FROM OLD.organization_id OR
      NEW.formula_id IS DISTINCT FROM OLD.formula_id OR
      NEW.id IS DISTINCT FROM OLD.id OR
      NEW.version_number IS DISTINCT FROM OLD.version_number OR
      NEW.snapshot_jsonb IS DISTINCT FROM OLD.snapshot_jsonb OR
      NEW.edited_by IS DISTINCT FROM OLD.edited_by OR
      NEW.created_by IS DISTINCT FROM OLD.created_by OR
      NEW.created_at IS DISTINCT FROM OLD.created_at OR
      NEW.published_by IS DISTINCT FROM OLD.published_by OR
      NEW.published_at IS DISTINCT FROM OLD.published_at
    ) THEN
      RAISE EXCEPTION 'Published formula content and identity are immutable';
    END IF;
    IF OLD.status = 'archived' AND NEW.status <> 'archived' OR
       OLD.status = 'published' AND NEW.status NOT IN ('published', 'archived') OR
       OLD.status = 'draft' AND NEW.status = 'archived' OR
       OLD.status = 'draft' AND NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid formula version transition';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NULL THEN
      RAISE EXCEPTION 'Formula revocation is permanent';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND (
      NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR
      NEW.revoked_by IS DISTINCT FROM OLD.revoked_by OR
      NEW.revoke_reason IS DISTINCT FROM OLD.revoke_reason
    ) THEN
      RAISE EXCEPTION 'Formula revocation history is immutable';
    END IF;
    IF OLD.status = 'archived' AND (
      NEW.archived_by IS DISTINCT FROM OLD.archived_by OR
      NEW.archived_at IS DISTINCT FROM OLD.archived_at
    ) THEN
      RAISE EXCEPTION 'Formula archive history is immutable';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'published' THEN
      NEW.published_by := COALESCE(auth.uid(), NEW.published_by);
      NEW.published_at := now();
    END IF;
    IF OLD.status = 'published' AND NEW.status = 'archived' THEN
      NEW.archived_by := COALESCE(auth.uid(), NEW.archived_by);
      NEW.archived_at := now();
    END IF;
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
      NEW.revoked_by := COALESCE(auth.uid(), NEW.revoked_by);
      NEW.revoked_at := now();
      IF length(btrim(COALESCE(NEW.revoke_reason, ''))) = 0 THEN RAISE EXCEPTION 'Revocation reason is required'; END IF;
    END IF;
  ELSE
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
  END IF;
  IF jsonb_typeof(NEW.snapshot_jsonb) <> 'object' OR
     NEW.snapshot_jsonb->>'id' IS DISTINCT FROM NEW.id::text OR
     NEW.snapshot_jsonb->>'formulaId' IS DISTINCT FROM NEW.formula_id::text OR
     NEW.snapshot_jsonb->>'version' IS DISTINCT FROM NEW.version_number::text OR
     NEW.snapshot_jsonb->>'engineVersion' IS DISTINCT FROM 'expression-v2' THEN
    RAISE EXCEPTION 'Formula version snapshot identity is invalid';
  END IF;
  IF NEW.status <> 'draft' AND (
     NEW.snapshot_jsonb->>'contentHash' IS NULL OR
     NEW.snapshot_jsonb->>'expression' IS NULL OR
     jsonb_typeof(NEW.snapshot_jsonb->'parameters') <> 'array' OR
     jsonb_typeof(NEW.snapshot_jsonb->'dependencies') <> 'array' OR
     jsonb_typeof(NEW.snapshot_jsonb->'output') <> 'object'
  ) THEN
    RAISE EXCEPTION 'Published formula snapshot is incomplete';
  END IF;
  IF NEW.status <> 'draft' AND (NEW.published_by IS NULL OR NEW.published_at IS NULL) THEN
    RAISE EXCEPTION 'Formula publication actor and time are required';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'draft' AND NEW.status = 'published' THEN
    FOR v_dep IN SELECT * FROM jsonb_array_elements(NEW.snapshot_jsonb->'dependencies') LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.formula_versions d
        WHERE d.id = (v_dep->>'formulaVersionId')::uuid
          AND d.organization_id = NEW.organization_id
          AND d.status = 'published' AND d.revoked_at IS NULL
      ) THEN RAISE EXCEPTION 'Nested formula dependency is unavailable'; END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_formula_version_update BEFORE INSERT OR UPDATE OR DELETE ON public.formula_versions
FOR EACH ROW EXECUTE FUNCTION public.guard_formula_version();

-- A form cannot publish an invented, cross-tenant, archived or revoked formula snapshot.
-- Runtime checks also reject later revocations; this trigger protects the publication boundary.
CREATE OR REPLACE FUNCTION public.guard_published_formula_pins()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_pin jsonb;
  v_version jsonb;
  v_record public.formula_versions%ROWTYPE;
  v_execution jsonb;
BEGIN
  IF NEW.status <> 'published' OR OLD.status = 'published' THEN RETURN NEW; END IF;
  FOR v_execution IN SELECT * FROM jsonb_path_query(NEW.schema_jsonb, '$.**.execution ? (@.language == "reusable")') LOOP
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.schema_jsonb->'formulaPins', '[]'::jsonb)) p
      WHERE p->>'rootVersionId' = v_execution->>'formulaVersionId'
    ) THEN
      RAISE EXCEPTION 'Reusable formula has no pinned version';
    END IF;
  END LOOP;
  FOR v_pin IN SELECT * FROM jsonb_array_elements(COALESCE(NEW.schema_jsonb->'formulaPins', '[]'::jsonb)) LOOP
    IF jsonb_typeof(v_pin->'versions') <> 'array' OR jsonb_array_length(v_pin->'versions') = 0 THEN
      RAISE EXCEPTION 'Formula pin closure is empty';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_pin->'versions') x WHERE x->>'id' = v_pin->>'rootVersionId') THEN
      RAISE EXCEPTION 'Formula pin root is absent';
    END IF;
    FOR v_version IN SELECT * FROM jsonb_array_elements(v_pin->'versions') LOOP
      SELECT * INTO v_record FROM public.formula_versions
      WHERE id = (v_version->>'id')::uuid AND organization_id = NEW.organization_id;
      IF NOT FOUND OR v_record.status <> 'published' OR v_record.revoked_at IS NOT NULL OR
         v_record.snapshot_jsonb IS DISTINCT FROM v_version OR
         NOT public.can_use_formula(NEW.organization_id, v_record.formula_id) THEN
        RAISE EXCEPTION 'Formula pin is unavailable, unauthorized or differs from the published library version';
      END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_published_formula_pins BEFORE UPDATE OF status ON public.form_versions
FOR EACH ROW EXECUTE FUNCTION public.guard_published_formula_pins();

ALTER TABLE public.formula_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.formula_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.formula_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY formula_definitions_read ON public.formula_definitions FOR SELECT TO authenticated
USING (public.is_organization_member(organization_id) AND public.can_use_formula(organization_id, id));
CREATE POLICY formula_versions_read ON public.formula_versions FOR SELECT TO authenticated
USING (public.is_organization_member(organization_id) AND
  (public.get_organization_role(organization_id) IN ('super_admin','business_admin') OR
   (status IN ('published','archived') AND public.can_use_formula(organization_id, formula_id))));
GRANT SELECT ON public.formula_definitions, public.formula_versions TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.formula_definitions, public.formula_versions, public.formula_access FROM authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.formula_definitions, public.formula_versions, public.formula_access TO service_role;

CREATE FUNCTION public.create_formula_with_draft(
  p_organization_id uuid, p_actor_id uuid, p_formula_id uuid, p_version_id uuid,
  p_name text, p_description text, p_snapshot jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_formula public.formula_definitions%ROWTYPE;
  v_version public.formula_versions%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.organization_memberships
    WHERE organization_id = p_organization_id AND user_id = p_actor_id AND status = 'active'
      AND role_key IN ('super_admin','business_admin')) THEN
    RAISE EXCEPTION 'Formula authoring is not authorized';
  END IF;
  INSERT INTO public.formula_definitions(id, organization_id, name, description, created_by)
  VALUES (p_formula_id, p_organization_id, p_name, p_description, p_actor_id) RETURNING * INTO v_formula;
  INSERT INTO public.formula_versions(id, organization_id, formula_id, version_number, snapshot_jsonb, created_by)
  VALUES (p_version_id, p_organization_id, p_formula_id, 1, p_snapshot, p_actor_id) RETURNING * INTO v_version;
  RETURN jsonb_build_object('formula', to_jsonb(v_formula), 'version', to_jsonb(v_version));
END;
$$;
REVOKE ALL ON FUNCTION public.create_formula_with_draft(uuid,uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_formula_with_draft(uuid,uuid,uuid,uuid,text,text,jsonb) TO service_role;
