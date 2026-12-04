-- Managed Supabase Auth is intentionally not modeled/migrated by Prisma.
-- Local isolated suites without that service keep only the nullable provider ID.
DO $migration$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN RETURN; END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'renewrelay_identity_bridge') THEN
    CREATE ROLE renewrelay_identity_bridge NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  CREATE SCHEMA IF NOT EXISTS renewrelay_private;
  REVOKE ALL ON SCHEMA renewrelay_private FROM PUBLIC;
  GRANT USAGE ON SCHEMA public, renewrelay_private TO renewrelay_identity_bridge;

  ALTER TABLE public.auth_users ADD CONSTRAINT auth_user_supabase_fk
    FOREIGN KEY ("supabaseUserId") REFERENCES auth.users(id) ON DELETE RESTRICT;

  -- A dedicated non-login trigger owner can sync display data, never roles/billing.
  GRANT SELECT, INSERT, UPDATE ON public.auth_users TO renewrelay_identity_bridge;
  GRANT SELECT ("userId", email), UPDATE (email) ON public.memberships TO renewrelay_identity_bridge;
  CREATE POLICY identity_bridge_profile ON public.auth_users TO renewrelay_identity_bridge
    USING (id = nullif(current_setting('renewrelay.identity_sync_user_id', true), ''))
    WITH CHECK (id = nullif(current_setting('renewrelay.identity_sync_user_id', true), '') AND id = "supabaseUserId"::text);
  CREATE POLICY identity_bridge_membership_email ON public.memberships TO renewrelay_identity_bridge
    USING ("userId" = nullif(current_setting('renewrelay.identity_sync_user_id', true), ''))
    WITH CHECK ("userId" = nullif(current_setting('renewrelay.identity_sync_user_id', true), ''));

  EXECUTE $function$
  CREATE FUNCTION renewrelay_private.sync_auth_identity() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
  DECLARE previous_actor text; display_name text; trusted_email text;
  BEGIN
    IF TG_TABLE_SCHEMA <> 'auth' OR TG_TABLE_NAME <> 'users' OR TG_OP NOT IN ('INSERT','UPDATE') THEN
      RAISE EXCEPTION 'Unsupported identity event' USING ERRCODE = '42501';
    END IF;
    trusted_email := lower(NEW.email);
    IF trusted_email IS NULL OR trusted_email = '' THEN
      RAISE EXCEPTION 'An email identity is required' USING ERRCODE = '23514';
    END IF;
    display_name := CASE
      WHEN jsonb_typeof(NEW.raw_user_meta_data -> 'full_name') = 'string' THEN NEW.raw_user_meta_data ->> 'full_name'
      WHEN jsonb_typeof(NEW.raw_user_meta_data -> 'name') = 'string' THEN NEW.raw_user_meta_data ->> 'name'
      ELSE split_part(trusted_email, '@', 1) END;
    display_name := left(trim(regexp_replace(display_name, '[[:cntrl:]]', ' ', 'g')), 120);
    IF display_name = '' THEN display_name := 'Your RenewRelay account'; END IF;
    previous_actor := current_setting('renewrelay.identity_sync_user_id', true);
    PERFORM set_config('renewrelay.identity_sync_user_id', NEW.id::text, true);
    INSERT INTO public.auth_users (id, "supabaseUserId", name, email, "emailVerified", "createdAt", "updatedAt")
    VALUES (NEW.id::text, NEW.id, display_name, trusted_email, NEW.email_confirmed_at IS NOT NULL,
      coalesce(NEW.created_at, now()), coalesce(NEW.updated_at, now()))
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
      "emailVerified" = EXCLUDED."emailVerified", "updatedAt" = EXCLUDED."updatedAt"
    WHERE public.auth_users."supabaseUserId" = EXCLUDED."supabaseUserId";
    IF NOT FOUND THEN RAISE EXCEPTION 'Identity mapping conflict' USING ERRCODE = '23514'; END IF;
    UPDATE public.memberships SET email = trusted_email WHERE "userId" = NEW.id::text;
    PERFORM set_config('renewrelay.identity_sync_user_id', coalesce(previous_actor, ''), true);
    RETURN NEW;
  END $body$;
  $function$;

  -- The bootstrap migrator must temporarily be able to transfer this one routine.
  GRANT CREATE ON SCHEMA renewrelay_private TO renewrelay_identity_bridge;
  REVOKE ALL ON FUNCTION renewrelay_private.sync_auth_identity() FROM PUBLIC;
  CREATE TRIGGER renewrelay_sync_auth_identity AFTER INSERT OR UPDATE OF email, email_confirmed_at, raw_user_meta_data
    ON auth.users FOR EACH ROW EXECUTE FUNCTION renewrelay_private.sync_auth_identity();
  ALTER FUNCTION renewrelay_private.sync_auth_identity() OWNER TO renewrelay_identity_bridge;
  REVOKE CREATE ON SCHEMA renewrelay_private FROM renewrelay_identity_bridge;

  -- Managed Auth tables already have RLS. Do not change their policies or grant
  -- runtime table access. Bootstrap gives this narrow private reader an admin owner.
  GRANT USAGE ON SCHEMA renewrelay_private TO renewrelay_auth;
  EXECUTE $function$
  CREATE FUNCTION renewrelay_private.identity_context(provider_user uuid, provider_session uuid)
  RETURNS TABLE ("id" text, "email" text, "emailVerified" boolean, "name" text,
    "sessionId" uuid, "createdAt" timestamptz, "expiresAt" timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $body$
    SELECT p.id, lower(u.email)::text, u.email_confirmed_at IS NOT NULL, p.name,
      s.id, s.created_at, least(coalesce(s.not_after, s.created_at + interval '7 days'), s.created_at + interval '7 days')
    FROM auth.users u JOIN auth.sessions s ON s.user_id = u.id
    JOIN public.auth_users p ON p."supabaseUserId" = u.id AND p.id = u.id::text
    WHERE u.id = provider_user AND s.id = provider_session
      AND public.current_actor() = provider_user::text
      AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.email_confirmed_at IS NOT NULL AND p."emailVerified" AND p.email = lower(u.email)
      AND s.created_at <= now() AND s.created_at > now() - interval '7 days'
      AND (s.not_after IS NULL OR s.not_after > now())
  $body$;
  $function$;
  REVOKE ALL ON FUNCTION renewrelay_private.identity_context(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION renewrelay_private.identity_context(uuid, uuid) TO renewrelay_auth;
END $migration$;
