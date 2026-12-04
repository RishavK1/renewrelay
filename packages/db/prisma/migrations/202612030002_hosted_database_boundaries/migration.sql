-- No email-based account linking: hosted identities must match their provider UUID.
ALTER TABLE auth_users ADD COLUMN "supabaseUserId" UUID;
CREATE UNIQUE INDEX auth_users_supabaseUserId_key ON auth_users ("supabaseUserId");
ALTER TABLE auth_users ADD CONSTRAINT auth_user_provider_id_matches
  CHECK ("supabaseUserId" IS NULL OR id = "supabaseUserId"::text);

-- Global server-owned identity / provider inbox tables still need RLS on Supabase.
-- Existing tenant policies are deliberately untouched.
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['auth_users','auth_sessions','auth_accounts','auth_verifications','auth_rate_limits'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tab);
    EXECUTE format('CREATE POLICY identity_server ON public.%I TO renewrelay_auth USING (true) WITH CHECK (true)', tab);
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['api_rate_limits','billing_events','mail_provider_events','suppressed_recipients'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tab);
    EXECUTE format('CREATE POLICY server_inbox ON public.%I TO renewrelay_app, renewrelay_worker USING (true) WITH CHECK (true)', tab);
  END LOOP;
END $$;

ALTER FUNCTION public.protect_decision_snapshot() SET search_path = pg_catalog, public;
ALTER FUNCTION public.check_decision_contact_client() SET search_path = pg_catalog, public;
