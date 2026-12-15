\set ON_ERROR_STOP on
SET ROLE service_role;
RESET request.jwt.claim.sub;

SELECT public.create_formula_with_draft(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-0000-4000-8000-000000000201',
  'aaaaaaaa-0000-4000-8000-000000000211',
  'QuickJS valid fixture', 'synthetic database test',
  '{"id":"aaaaaaaa-0000-4000-8000-000000000211","formulaId":"aaaaaaaa-0000-4000-8000-000000000201","version":1,"engineVersion":"quickjs-v1","expression":"","code":"function calculate(input) { return input.amount; }","source":"function calculate(input) { return input.amount; }","codeLanguage":"javascript","compiledCode":"function calculate(input) { return input.amount; }","compiledJs":"function calculate(input) { return input.amount; }","compilerVersion":"javascript-es2020-v1","parameters":[{"key":"amount","type":"decimal","required":true}],"dependencies":[],"output":{"type":"decimal","policy":{"scale":2,"significantDigits":40,"rounding":"half-even","roundingStage":"result"}},"contentHash":"sha256:test"}'::jsonb
);
DO $$ BEGIN
  UPDATE public.formula_versions SET status='published', published_by='11111111-1111-4111-8111-111111111111'
    WHERE id='aaaaaaaa-0000-4000-8000-000000000211';
  IF (SELECT status FROM public.formula_versions WHERE id='aaaaaaaa-0000-4000-8000-000000000211') <> 'published' THEN
    RAISE EXCEPTION 'Valid quickjs-v1 formula version was not accepted';
  END IF;
  BEGIN
    INSERT INTO public.formula_versions(organization_id,formula_id,id,version_number,snapshot_jsonb,created_by)
    VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000201',
      'aaaaaaaa-0000-4000-8000-000000000212',2,
      '{"id":"aaaaaaaa-0000-4000-8000-000000000212","formulaId":"aaaaaaaa-0000-4000-8000-000000000201","version":2,"engineVersion":"quickjs-v1","parameters":[],"output":{"type":"decimal","policy":{}},"dependencies":[]}'::jsonb,
      '11111111-1111-4111-8111-111111111111');
    RAISE EXCEPTION 'Malformed QuickJS snapshot was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Malformed QuickJS snapshot was accepted' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.formula_versions SET snapshot_jsonb=jsonb_set(snapshot_jsonb,'{source}','"changed"')
      WHERE id='aaaaaaaa-0000-4000-8000-000000000211';
    RAISE EXCEPTION 'Published QuickJS version content was mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Published QuickJS version content was mutable' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
SELECT 'quickjs formula version assertions passed' AS result;
