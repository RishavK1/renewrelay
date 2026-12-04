-- Disposable fixtures are always rolled back, including on failed assertions.
BEGIN;
DO $verify$
DECLARE first_id uuid := gen_random_uuid(); second_id uuid := gen_random_uuid();
  first_session uuid := gen_random_uuid(); second_session uuid := gen_random_uuid();
  extra_session uuid := gen_random_uuid();
  third_id uuid := gen_random_uuid(); third_session uuid := gen_random_uuid();
  first_workspace uuid := gen_random_uuid(); second_workspace uuid := gen_random_uuid();
  total bigint; name_text text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('renewrelay_app','renewrelay_auth','renewrelay_worker','renewrelay_identity_bridge','renewrelay_migrator') AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'Database roles must retain restricted privileges'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='renewrelay_identity_bridge' AND rolcanlogin) THEN
    RAISE EXCEPTION 'Identity trigger role must never permit login'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)) THEN
    RAISE EXCEPTION 'An internal table is missing forced RLS'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(role_name) WHERE n.nspname='public' AND c.relkind='r' AND (has_table_privilege(r.role_name,c.oid,'SELECT') OR has_table_privilege(r.role_name,c.oid,'INSERT') OR has_table_privilege(r.role_name,c.oid,'UPDATE') OR has_table_privilege(r.role_name,c.oid,'DELETE'))) THEN
    RAISE EXCEPTION 'Internal tables are exposed through a browser-facing role'; END IF;
  IF has_function_privilege('anon','renewrelay_private.identity_context(uuid,uuid)','EXECUTE') OR has_function_privilege('authenticated','renewrelay_private.identity_context(uuid,uuid)','EXECUTE') OR has_function_privilege('renewrelay_app','renewrelay_private.identity_context(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Private identity reader is exposed'; END IF;
  IF has_function_privilege('renewrelay_auth','renewrelay_private.sync_auth_identity()','EXECUTE') OR has_function_privilege('anon','renewrelay_private.sync_auth_identity()','EXECUTE') THEN
    RAISE EXCEPTION 'Trigger function is callable outside its managed trigger'; END IF;
  IF has_column_privilege('renewrelay_auth','auth.users','encrypted_password','SELECT') OR has_column_privilege('renewrelay_auth','auth.sessions','refresh_token_hmac_key','SELECT') THEN
    RAISE EXCEPTION 'Auth runtime can read managed credential material'; END IF;

  -- Representative managed-provider events, not an HTTP/provider acceptance test.
  INSERT INTO auth.users(id,email,email_confirmed_at,created_at,updated_at,raw_user_meta_data)
    VALUES(first_id,'hosted-first-'||first_id||'@example.test',now(),now(),now(),'{"full_name":"Synthetic first user","role":"owner","workspaceId":"forged"}'::jsonb),
          (second_id,'hosted-second-'||second_id||'@example.test',now(),now(),now(),'{"name":"Synthetic second user"}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.auth_users WHERE id=first_id::text AND "supabaseUserId"=first_id AND "emailVerified" AND name='Synthetic first user') THEN
    RAISE EXCEPTION 'Provider identity did not synchronize correctly'; END IF;
  IF EXISTS (SELECT 1 FROM public.memberships WHERE "userId" IN(first_id::text,second_id::text)) THEN
    RAISE EXCEPTION 'User metadata granted workspace access'; END IF;
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(first_session,first_id,now(),now()),(second_session,second_id,now(),now());
  INSERT INTO public.workspaces(id,name,timezone,"updatedAt") VALUES(first_workspace,'Hosted isolated first','UTC',now()),(second_workspace,'Hosted isolated second','UTC',now());
  INSERT INTO public.workspace_billing("workspaceId","trialEndsAt") VALUES(first_workspace,now()+interval '14 days'),(second_workspace,now()+interval '14 days');
  INSERT INTO public.memberships("workspaceId","userId",email,role) SELECT first_workspace,id,email,'owner'::public."Role" FROM public.auth_users WHERE id=first_id::text;
  INSERT INTO public.memberships("workspaceId","userId",email,role) SELECT second_workspace,id,email,'owner'::public."Role" FROM public.auth_users WHERE id=second_id::text;

  PERFORM set_config('renewrelay.actor_id',first_id::text,true);
  EXECUTE 'SET LOCAL ROLE renewrelay_auth';
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>1 THEN RAISE EXCEPTION 'Valid identity/session unavailable'; END IF;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(second_id,second_session);
  IF total<>0 THEN RAISE EXCEPTION 'Foreign identity bypassed actor binding'; END IF;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,second_session);
  IF total<>0 THEN RAISE EXCEPTION 'Foreign session bypassed identity binding'; END IF;
  SELECT count(*) INTO total FROM renewrelay_private.account_sessions(first_id,first_session,NULL,101);
  IF total<>1 THEN RAISE EXCEPTION 'Own account session list incorrect'; END IF;
  SELECT renewrelay_private.revoke_account_sessions(first_id,first_session,second_session,false) INTO total;
  IF total<>0 THEN RAISE EXCEPTION 'Foreign session was revoked'; END IF;
  BEGIN
    PERFORM renewrelay_private.account_sessions(second_id,second_session,NULL,101);
    RAISE EXCEPTION 'Foreign session directory allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM renewrelay_private.account_sessions(first_id,first_session,second_session,101);
    RAISE EXCEPTION 'Foreign cursor allowed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM renewrelay_private.delete_account(first_id,first_session,'wrong@example.test');
    RAISE EXCEPTION 'Wrong deletion email accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM renewrelay_private.delete_account(first_id,first_session,'hosted-first-'||first_id||'@example.test');
    RAISE EXCEPTION 'Retained account deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  EXECUTE 'RESET ROLE';

  PERFORM set_config('renewrelay.workspace_id' ,first_workspace::text,true);
  EXECUTE 'SET LOCAL ROLE renewrelay_app';
  SELECT count(*) INTO total FROM public.workspaces;
  IF total<>1 THEN RAISE EXCEPTION 'Tenant RLS read isolation failed'; END IF;
  BEGIN
    UPDATE public.workspaces SET name='Unexpected' WHERE id=second_workspace;
    GET DIAGNOSTICS total=ROW_COUNT;
    IF total<>0 THEN RAISE EXCEPTION 'Foreign workspace was modified'; END IF;
  END;
  BEGIN
    INSERT INTO public.clients(id,"workspaceId",name,"updatedAt") VALUES(gen_random_uuid(),second_workspace,'Denied foreign client',now());
    RAISE EXCEPTION 'Cross-tenant insert allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('renewrelay.workspace_id','',true);
  PERFORM set_config('renewrelay.actor_id','',true);
  EXECUTE 'SET LOCAL ROLE renewrelay_app';
  SELECT count(*) INTO total FROM public.workspaces;
  IF total<>0 THEN RAISE EXCEPTION 'Empty tenant/actor context leaked workspaces'; END IF;
  EXECUTE 'RESET ROLE';

  UPDATE auth.users SET email='hosted-changed-'||first_id||'@example.test',raw_user_meta_data='{"full_name":"","role":"owner"}'::jsonb,updated_at=now() WHERE id=first_id;
  IF NOT EXISTS (SELECT 1 FROM public.memberships m JOIN public.auth_users u ON u.id=m."userId" WHERE u.id=first_id::text AND m.email=u.email) THEN
    RAISE EXCEPTION 'Verified provider email change left a stale staff delivery address'; END IF;
  SELECT name INTO name_text FROM public.auth_users WHERE id=first_id::text;
  IF name_text<>'Your RenewRelay account' THEN RAISE EXCEPTION 'Empty profile name fallback failed'; END IF;
  IF coalesce(current_setting('renewrelay.identity_sync_user_id',true),'')<>'' THEN RAISE EXCEPTION 'Identity sync leaked transaction context'; END IF;

  PERFORM set_config('renewrelay.actor_id',first_id::text,true);
  UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id=first_id;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Banned user still has access'; END IF;
  UPDATE auth.users SET banned_until=NULL,email_confirmed_at=NULL WHERE id=first_id;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Unverified user still has access'; END IF;
  UPDATE auth.users SET email_confirmed_at=now(),deleted_at=now() WHERE id=first_id;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Soft-deleted user still has access'; END IF;
  UPDATE auth.users SET deleted_at=NULL WHERE id=first_id;
  UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id=first_session;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Expired session still has access'; END IF;
  UPDATE auth.sessions SET not_after=NULL,created_at=now()-interval '8 days' WHERE id=first_session;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Absolute session lifetime bypass'; END IF;
  DELETE FROM auth.sessions WHERE id=first_session;
  SELECT count(*) INTO total FROM renewrelay_private.identity_context(first_id,first_session);
  IF total<>0 THEN RAISE EXCEPTION 'Revoked session still has access'; END IF;
  BEGIN
    UPDATE public.auth_users SET "supabaseUserId"=second_id WHERE id=first_id::text;
    RAISE EXCEPTION 'Provider mapping could be reassigned';
  EXCEPTION WHEN check_violation OR unique_violation THEN NULL; END;
  BEGIN
    DELETE FROM auth.users WHERE id=first_id;
    RAISE EXCEPTION 'Retained identity did not block managed-user deletion';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  INSERT INTO auth.users(id,email,email_confirmed_at,created_at,updated_at,raw_user_meta_data)
    VALUES(third_id,'hosted-delete-'||third_id||'@example.test',now(),now(),now(),'{}'::jsonb);
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(third_session,third_id,now(),now()),(extra_session,third_id,now(),now());
  PERFORM set_config('renewrelay.actor_id',third_id::text,true);
  EXECUTE 'SET LOCAL ROLE renewrelay_auth';
  PERFORM renewrelay_private.prepare_password_reset(third_id,third_session);
  EXECUTE 'RESET ROLE';
  IF EXISTS(SELECT 1 FROM auth.sessions WHERE id=extra_session) OR NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=third_session) THEN RAISE EXCEPTION 'Reset preparation did not isolate recovery session'; END IF;
  EXECUTE 'SET LOCAL ROLE renewrelay_auth';
  PERFORM renewrelay_private.finish_password_reset(third_id,third_session);
  EXECUTE 'RESET ROLE';
  IF EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=third_id) OR NOT EXISTS(SELECT 1 FROM public.auth_security_events WHERE "userId"=third_id::text AND event='password.reset') THEN RAISE EXCEPTION 'Reset completion failed to revoke/audit'; END IF;
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(third_session,third_id,now(),now());
  EXECUTE 'SET LOCAL ROLE renewrelay_auth';
  IF NOT renewrelay_private.delete_account(third_id,third_session,'hosted-delete-'||third_id||'@example.test') THEN RAISE EXCEPTION 'Eligible account deletion not confirmed'; END IF;
  EXECUTE 'RESET ROLE';
  IF EXISTS(SELECT 1 FROM auth.users WHERE id=third_id) OR EXISTS(SELECT 1 FROM public.auth_users WHERE id=third_id::text) OR EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=third_id) THEN RAISE EXCEPTION 'Eligible account deletion incomplete'; END IF;
END $verify$;
ROLLBACK;
