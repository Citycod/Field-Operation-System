-- Tour progress follows a user across devices and is isolated by organization.
CREATE TABLE public.user_onboarding_progress (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  tour_key text NOT NULL CHECK (tour_key IN ('welcome', 'platform', 'formulas', 'forms', 'builder', 'code-editor')),
  state text NOT NULL CHECK (state IN ('completed', 'skipped')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, organization_id, tour_key)
);

ALTER TABLE public.user_onboarding_progress ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_onboarding_progress_select ON public.user_onboarding_progress
  FOR SELECT TO authenticated USING (
    user_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.organization_memberships m
      WHERE m.user_id = auth.uid() AND m.organization_id = user_onboarding_progress.organization_id AND m.status = 'active'
    )
  );
CREATE POLICY user_onboarding_progress_insert ON public.user_onboarding_progress
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.organization_memberships m
      WHERE m.user_id = auth.uid() AND m.organization_id = user_onboarding_progress.organization_id AND m.status = 'active'
    )
  );
CREATE POLICY user_onboarding_progress_update ON public.user_onboarding_progress
  FOR UPDATE TO authenticated USING (
    user_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.organization_memberships m
      WHERE m.user_id = auth.uid() AND m.organization_id = user_onboarding_progress.organization_id AND m.status = 'active'
    )
  ) WITH CHECK (
    user_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.organization_memberships m
      WHERE m.user_id = auth.uid() AND m.organization_id = user_onboarding_progress.organization_id AND m.status = 'active'
    )
  );
GRANT SELECT, INSERT, UPDATE ON public.user_onboarding_progress TO authenticated;
