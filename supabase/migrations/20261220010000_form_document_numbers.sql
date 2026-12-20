-- Atomic organization/year/prefix document numbering for authenticated forms.
CREATE TABLE public.form_document_counters (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  document_year integer NOT NULL,
  prefix text NOT NULL,
  last_value bigint NOT NULL CHECK (last_value > 0),
  PRIMARY KEY (organization_id, document_year, prefix)
);
ALTER TABLE public.form_document_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.form_document_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.next_form_document_number(p_organization_id uuid, p_prefix text, p_digits integer DEFAULT 6)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_prefix text := upper(btrim(p_prefix));
  v_year integer;
  v_next bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.organization_memberships
    WHERE organization_id = p_organization_id AND user_id = auth.uid() AND status = 'active'
  ) THEN RAISE EXCEPTION 'Organization access required'; END IF;
  IF v_prefix !~ '^[A-Z][A-Z0-9]{0,9}$' OR p_digits NOT BETWEEN 3 AND 12 THEN
    RAISE EXCEPTION 'Invalid document number configuration';
  END IF;
  SELECT EXTRACT(YEAR FROM now() AT TIME ZONE COALESCE(p.timezone, 'UTC'))::integer
    INTO v_year FROM public.organization_profiles p WHERE p.organization_id = p_organization_id;
  v_year := COALESCE(v_year, EXTRACT(YEAR FROM now() AT TIME ZONE 'UTC')::integer);
  INSERT INTO public.form_document_counters (organization_id, document_year, prefix, last_value)
    VALUES (p_organization_id, v_year, v_prefix, 1)
    ON CONFLICT (organization_id, document_year, prefix)
    DO UPDATE SET last_value = form_document_counters.last_value + 1
    RETURNING last_value INTO v_next;
  IF v_next >= power(10::numeric, p_digits) THEN RAISE EXCEPTION 'Document number sequence exhausted'; END IF;
  RETURN v_prefix || '-' || v_year || '-' || lpad(v_next::text, p_digits, '0');
END;
$$;
REVOKE ALL ON FUNCTION public.next_form_document_number(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_form_document_number(uuid, text, integer) TO authenticated;
