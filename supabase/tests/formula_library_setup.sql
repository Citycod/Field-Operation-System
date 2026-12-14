CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
CREATE TABLE public.organizations(id uuid PRIMARY KEY);
CREATE TABLE public.audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  event_type text NOT NULL, entity_id uuid NOT NULL, actor_id uuid NOT NULL);
CREATE FUNCTION public.server_record_audit_event(p_organization_id uuid, p_actor_id uuid,
  p_actor_kind text, p_event_type text, p_entity_type text, p_entity_id uuid,
  p_action text, p_metadata jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_id uuid;
BEGIN
  IF current_setting('test.audit_fail', true) = 'on' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF;
  INSERT INTO public.audit_logs(organization_id,event_type,entity_id,actor_id)
  VALUES (p_organization_id,p_event_type,p_entity_id,p_actor_id) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
CREATE TABLE public.organization_memberships(organization_id uuid, user_id uuid, role_key text, status text);
CREATE FUNCTION public.get_organization_role(p_org uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role_key FROM public.organization_memberships
  WHERE organization_id = p_org AND user_id = auth.uid() AND status = 'active' LIMIT 1;
$$;
CREATE FUNCTION public.is_organization_member(p_org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.organization_memberships
    WHERE organization_id = p_org AND user_id = auth.uid() AND status = 'active');
$$;
CREATE TABLE public.form_versions(
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, status text NOT NULL, schema_jsonb jsonb NOT NULL
);
GRANT USAGE ON SCHEMA public, auth TO authenticated;
GRANT SELECT ON auth.users TO authenticated;
GRANT SELECT ON public.form_versions TO authenticated;
GRANT INSERT, UPDATE ON public.form_versions TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid(), public.get_organization_role(uuid), public.is_organization_member(uuid) TO authenticated;
GRANT USAGE ON SCHEMA public, auth TO service_role;
GRANT SELECT ON public.organization_memberships TO service_role;
GRANT SELECT ON public.audit_logs TO service_role;
GRANT EXECUTE ON FUNCTION auth.uid(), public.get_organization_role(uuid), public.is_organization_member(uuid) TO service_role;

INSERT INTO auth.users(id) VALUES
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');
INSERT INTO public.organizations(id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.organization_memberships VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','business_admin','active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','manager','active');
