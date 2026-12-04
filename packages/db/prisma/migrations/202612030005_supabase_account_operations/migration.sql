-- Provider-admin migration. Managed Auth tables are never granted to runtime roles.
DO $migration$ BEGIN
 IF to_regclass('auth.users') IS NULL THEN RETURN; END IF;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.account_sessions(actor uuid, current_session uuid, cursor_id uuid, page_size integer)
 RETURNS TABLE(id text,"createdAt" timestamptz,"expiresAt" timestamptz,"ipAddress" text,"userAgent" text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
 DECLARE cursor_time timestamptz;
 BEGIN
  IF NOT EXISTS(SELECT 1 FROM renewrelay_private.identity_context(actor,current_session)) THEN RAISE EXCEPTION 'Identity unavailable' USING ERRCODE='42501'; END IF;
  IF page_size IS NULL OR page_size<1 OR page_size>101 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  IF cursor_id IS NOT NULL THEN
   SELECT s.created_at INTO cursor_time FROM auth.sessions s WHERE s.id=cursor_id AND s.user_id=actor;
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='22023'; END IF;
  END IF;
  RETURN QUERY SELECT s.id::text,s.created_at,least(coalesce(s.not_after,s.created_at+interval '7 days'),s.created_at+interval '7 days'),host(s.ip),left(s.user_agent,512)
   FROM auth.sessions s WHERE s.user_id=actor AND s.created_at<=now() AND s.created_at>now()-interval '7 days' AND (s.not_after IS NULL OR s.not_after>now())
   AND (cursor_id IS NULL OR (s.created_at,s.id)<(cursor_time,cursor_id)) ORDER BY s.created_at DESC,s.id DESC LIMIT page_size;
 END $body$
 $sql$;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.account_providers(actor uuid,current_session uuid)
 RETURNS TABLE("providerId" text,"accountId" text,"createdAt" timestamptz,"updatedAt" timestamptz)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $body$
  SELECT i.provider,i.provider_id,i.created_at,i.updated_at FROM auth.identities i
  WHERE i.user_id=actor AND EXISTS(SELECT 1 FROM renewrelay_private.identity_context(actor,current_session)) ORDER BY i.created_at,i.id LIMIT 100
 $body$
 $sql$;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.revoke_account_sessions(actor uuid,current_session uuid,target uuid,revoke_all boolean)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
 DECLARE signed_at timestamptz; affected integer;
 BEGIN
  SELECT c."createdAt" INTO signed_at FROM renewrelay_private.identity_context(actor,current_session) c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Identity unavailable' USING ERRCODE='42501'; END IF;
  IF revoke_all IS NULL OR (NOT revoke_all AND target IS NULL) THEN RAISE EXCEPTION 'Invalid target' USING ERRCODE='22023'; END IF;
  IF (revoke_all OR target<>current_session) AND signed_at<now()-interval '10 minutes' THEN RAISE EXCEPTION 'Recent sign-in required' USING ERRCODE='42501'; END IF;
  DELETE FROM auth.sessions s WHERE s.user_id=actor AND (revoke_all OR s.id=target);
  GET DIAGNOSTICS affected=ROW_COUNT;
  RETURN affected;
 END $body$
 $sql$;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.prepare_password_reset(actor uuid,recovery_session uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
 BEGIN
  IF public.current_actor() IS DISTINCT FROM actor::text OR NOT EXISTS(SELECT 1 FROM auth.sessions s JOIN auth.users u ON u.id=s.user_id WHERE s.id=recovery_session AND s.user_id=actor AND s.created_at<=now() AND s.created_at>now()-interval '10 minutes' AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())) THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='42501'; END IF;
  -- Revoke old sessions before the provider password write; recovery never grants app access.
  DELETE FROM auth.sessions s WHERE s.user_id=actor AND s.id<>recovery_session;
 END $body$
 $sql$;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.finish_password_reset(actor uuid,recovery_session uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
 BEGIN
  PERFORM renewrelay_private.prepare_password_reset(actor,recovery_session);
  DELETE FROM auth.sessions s WHERE s.user_id=actor AND s.id=recovery_session;
  INSERT INTO public.auth_security_events("userId",event,details) VALUES(actor::text,'password.reset','{}'::jsonb);
 END $body$
 $sql$;

 EXECUTE $sql$
 CREATE FUNCTION renewrelay_private.delete_account(actor uuid,current_session uuid,confirmed_email text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
 DECLARE identity_email text; signed_at timestamptz;
 BEGIN
  SELECT c.email,c."createdAt" INTO identity_email,signed_at FROM renewrelay_private.identity_context(actor,current_session) c;
  IF NOT FOUND OR signed_at<now()-interval '10 minutes' THEN RAISE EXCEPTION 'Recent sign-in required' USING ERRCODE='42501'; END IF;
  IF lower(confirmed_email) IS DISTINCT FROM identity_email THEN RAISE EXCEPTION 'Confirmation mismatch' USING ERRCODE='22023'; END IF;
  -- The profile FK serializes membership insertion against identity deletion.
  PERFORM 1 FROM public.auth_users p WHERE p.id=actor::text FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.memberships m WHERE m."userId"=actor::text) THEN RAISE EXCEPTION 'Identity retained by workspace' USING ERRCODE='23503'; END IF;
  DELETE FROM public.auth_users p WHERE p.id=actor::text;
  DELETE FROM auth.users u WHERE u.id=actor;
  RETURN FOUND;
 END $body$
 $sql$;

 REVOKE ALL ON FUNCTION renewrelay_private.account_sessions(uuid,uuid,uuid,integer),renewrelay_private.account_providers(uuid,uuid),renewrelay_private.revoke_account_sessions(uuid,uuid,uuid,boolean),renewrelay_private.prepare_password_reset(uuid,uuid),renewrelay_private.finish_password_reset(uuid,uuid),renewrelay_private.delete_account(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION renewrelay_private.account_sessions(uuid,uuid,uuid,integer),renewrelay_private.account_providers(uuid,uuid),renewrelay_private.revoke_account_sessions(uuid,uuid,uuid,boolean),renewrelay_private.prepare_password_reset(uuid,uuid),renewrelay_private.finish_password_reset(uuid,uuid),renewrelay_private.delete_account(uuid,uuid,text) TO renewrelay_auth;
END $migration$;
