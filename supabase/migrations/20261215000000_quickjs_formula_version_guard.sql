-- Migration: accept and structurally validate immutable QuickJS formula snapshots.
-- Preserve the existing trigger function and replace only its engine identity check.
BEGIN;

CREATE OR REPLACE FUNCTION public.valid_quickjs_formula_snapshot(p_snapshot jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(
    jsonb_typeof(p_snapshot) = 'object'
    AND jsonb_typeof(p_snapshot->'source') = 'string'
    AND length(btrim(p_snapshot->>'source')) > 0
    AND jsonb_typeof(p_snapshot->'compiledJs') = 'string'
    AND length(btrim(p_snapshot->>'compiledJs')) > 0
    AND jsonb_typeof(p_snapshot->'compilerVersion') = 'string'
    AND length(btrim(p_snapshot->>'compilerVersion')) > 0
    AND jsonb_typeof(p_snapshot->'contentHash') = 'string'
    AND length(btrim(p_snapshot->>'contentHash')) > 0
    AND p_snapshot->>'source' = p_snapshot->>'code'
    AND p_snapshot->>'compiledJs' = p_snapshot->>'compiledCode'
    AND p_snapshot->>'codeLanguage' IN ('javascript', 'typescript')
    AND jsonb_typeof(p_snapshot->'parameters') = 'array'
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_snapshot->'parameters') = 'array'
        THEN p_snapshot->'parameters' ELSE '[]'::jsonb END) AS input(value)
      WHERE jsonb_typeof(input.value) <> 'object'
         OR jsonb_typeof(input.value->'key') <> 'string'
         OR length(btrim(input.value->>'key')) = 0
         OR input.value->>'type' NOT IN ('decimal', 'boolean', 'string')
         OR jsonb_typeof(input.value->'required') <> 'boolean'
    )
    AND jsonb_typeof(p_snapshot->'output') = 'object'
    AND p_snapshot->'output'->>'type' IN ('decimal', 'boolean', 'string')
    AND jsonb_typeof(p_snapshot->'output'->'policy') = 'object',
    false
  );
$$;
REVOKE ALL ON FUNCTION public.valid_quickjs_formula_snapshot(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.valid_quickjs_formula_snapshot(jsonb) TO service_role;

DO $$
DECLARE
  v_definition text;
  v_old text := $old$NEW.snapshot_jsonb->>'engineVersion' IS DISTINCT FROM 'expression-v2' THEN$old$;
  v_new text := $new$(NEW.snapshot_jsonb->>'engineVersion' IS NULL OR NEW.snapshot_jsonb->>'engineVersion' NOT IN ('expression-v2', 'quickjs-v1')) THEN$new$;
  v_anchor text := $anchor$  IF NEW.status <> 'draft' AND ($anchor$;
  v_validation text := $validation$  IF NEW.snapshot_jsonb->>'engineVersion' = 'quickjs-v1'
     AND NOT public.valid_quickjs_formula_snapshot(NEW.snapshot_jsonb) THEN
    RAISE EXCEPTION 'QuickJS formula version snapshot is incomplete or invalid';
  END IF;
$validation$;
BEGIN
  v_definition := pg_get_functiondef('public.guard_formula_version()'::regprocedure);
  IF position(v_old in v_definition) = 0 OR position(v_anchor in v_definition) = 0 THEN
    RAISE EXCEPTION 'Unexpected public.guard_formula_version definition; migration aborted';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  v_definition := replace(v_definition, v_anchor, v_validation || v_anchor);
  EXECUTE v_definition;
END $$;

COMMIT;
