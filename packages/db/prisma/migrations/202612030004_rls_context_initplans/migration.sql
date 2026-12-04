-- Transaction context is constant within each statement. Evaluate it once rather
-- than for every row, preserving all original policy predicates and role scopes.
ALTER POLICY decision_link_lookup ON public.decision_links
  USING (public.current_workspace() IS NULL AND digest = (SELECT nullif(current_setting('renewrelay.decision_digest', true), '')));
ALTER POLICY session_exchange ON public.decision_sessions
  USING ("linkDigest" = (SELECT nullif(current_setting('renewrelay.decision_digest', true), '')));
ALTER POLICY session_scope ON public.decision_sessions
  USING (digest = (SELECT nullif(current_setting('renewrelay.session_digest', true), '')))
  WITH CHECK (digest = (SELECT nullif(current_setting('renewrelay.session_digest', true), '')));
ALTER POLICY invitation_lookup ON public.invitations
  USING (public.current_workspace() IS NULL AND "tokenDigest" = (SELECT nullif(current_setting('renewrelay.invite_digest', true), '')));

-- Managed Auth is absent in local backend-only test databases.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='auth_users' AND policyname='identity_bridge_profile') THEN
    ALTER POLICY identity_bridge_profile ON public.auth_users
      USING (id = (SELECT nullif(current_setting('renewrelay.identity_sync_user_id', true), '')))
      WITH CHECK (id = (SELECT nullif(current_setting('renewrelay.identity_sync_user_id', true), '')) AND id = "supabaseUserId"::text);
    ALTER POLICY identity_bridge_membership_email ON public.memberships
      USING ("userId" = (SELECT nullif(current_setting('renewrelay.identity_sync_user_id', true), '')))
      WITH CHECK ("userId" = (SELECT nullif(current_setting('renewrelay.identity_sync_user_id', true), '')));
  END IF;
END $$;
