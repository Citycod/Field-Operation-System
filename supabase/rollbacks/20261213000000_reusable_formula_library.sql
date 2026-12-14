-- Safe rollback for an unused Release A migration only.
-- If any formulas or pinned forms exist, retain the additive tables and roll back application code instead.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.formula_definitions) OR
     EXISTS (SELECT 1 FROM public.form_versions WHERE jsonb_array_length(COALESCE(schema_jsonb->'formulaPins','[]'::jsonb)) > 0) THEN
    RAISE EXCEPTION 'Formula data or pinned forms exist; preserve the additive schema and use an application rollback.';
  END IF;
END $$;
DROP TRIGGER IF EXISTS guard_published_formula_pins ON public.form_versions;
DROP FUNCTION IF EXISTS public.guard_published_formula_pins();
DROP FUNCTION IF EXISTS public.create_formula_with_draft(uuid,uuid,uuid,uuid,text,text,jsonb);
DROP FUNCTION IF EXISTS public.revoke_formula_role_access(uuid,uuid,text,uuid);
DROP TRIGGER IF EXISTS audit_formula_definition ON public.formula_definitions;
DROP TRIGGER IF EXISTS audit_formula_version ON public.formula_versions;
DROP TRIGGER IF EXISTS audit_formula_access ON public.formula_access;
DROP FUNCTION IF EXISTS public.audit_formula_change();
DROP TRIGGER IF EXISTS guard_formula_version_update ON public.formula_versions;
DROP FUNCTION IF EXISTS public.guard_formula_version();
DROP FUNCTION IF EXISTS public.can_use_formula(uuid,uuid);
DROP TABLE public.formula_access;
DROP TABLE public.formula_versions;
DROP TABLE public.formula_definitions;
COMMIT;
