-- Safe rollback: refuse while any QuickJS formula version exists, since the
-- prior guard would reject these records. Published expression immutability is retained.
BEGIN;
DO $$
DECLARE
  v_definition text;
  v_new text := $new$(NEW.snapshot_jsonb->>'engineVersion' IS NULL OR NEW.snapshot_jsonb->>'engineVersion' NOT IN ('expression-v2', 'quickjs-v1')) THEN$new$;
  v_old text := $old$NEW.snapshot_jsonb->>'engineVersion' IS DISTINCT FROM 'expression-v2' THEN$old$;
  v_validation text := $validation$  IF NEW.snapshot_jsonb->>'engineVersion' = 'quickjs-v1'
     AND NOT public.valid_quickjs_formula_snapshot(NEW.snapshot_jsonb) THEN
    RAISE EXCEPTION 'QuickJS formula version snapshot is incomplete or invalid';
  END IF;
$validation$;
BEGIN
  IF EXISTS (SELECT 1 FROM public.formula_versions WHERE snapshot_jsonb->>'engineVersion' = 'quickjs-v1') THEN
    RAISE EXCEPTION 'QuickJS formula versions exist; retain the guard and roll back application code instead.';
  END IF;
  v_definition := pg_get_functiondef('public.guard_formula_version()'::regprocedure);
  IF position(v_new in v_definition) = 0 OR position(v_validation in v_definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected public.guard_formula_version definition; rollback aborted';
  END IF;
  v_definition := replace(v_definition, v_new, v_old);
  v_definition := replace(v_definition, v_validation, '');
  EXECUTE v_definition;
END $$;
DROP FUNCTION public.valid_quickjs_formula_snapshot(jsonb);
COMMIT;
