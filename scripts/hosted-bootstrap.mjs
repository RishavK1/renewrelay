import {createHash} from 'node:crypto';
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/** One-time empty-project installer. Prisma checksums remain the domain-schema history. */
export async function hostedBootstrap(root = process.cwd()) {
  const directory = resolve(root, 'packages/db/prisma/migrations');
  const names = (await readdir(directory)).filter(name=>/^\d{12}_[a-z0-9_]+$/.test(name)).sort();
  if (!names.length) throw new Error('No reviewed migrations found.');
  const migration = await Promise.all(names.map(async name=>{const sql=await readFile(resolve(directory,name,'migration.sql'),'utf8');return {name,sql,checksum:createHash('sha256').update(sql).digest('hex')};}));
  const preflight = `
DO $$ BEGIN
 IF current_database() <> 'postgres' OR to_regclass('auth.users') IS NULL THEN RAISE EXCEPTION 'Expected a Supabase project database'; END IF;
 IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public') OR EXISTS (SELECT 1 FROM auth.users) THEN RAISE EXCEPTION 'Bootstrap requires an empty project; use reviewed forward migrations for existing data'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname LIKE 'renewrelay_%') THEN RAISE EXCEPTION 'Unexpected existing RenewRelay roles'; END IF;
END $$;
CREATE ROLE renewrelay_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE renewrelay_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE renewrelay_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE renewrelay_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE renewrelay_identity_bridge NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT renewrelay_migrator, renewrelay_app, renewrelay_auth, renewrelay_worker, renewrelay_identity_bridge TO postgres;
GRANT USAGE, CREATE ON SCHEMA public TO renewrelay_migrator;
GRANT CREATE ON DATABASE postgres TO renewrelay_migrator;
SET LOCAL ROLE renewrelay_migrator;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
CREATE TABLE public._prisma_migrations (
 id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
 migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
 started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0
);
`;
  const quote=value=>"'"+value.replaceAll("'","''")+"'";
  // Supabase does not delegate Auth-schema USAGE/TRIGGER/REFERENCES. Only the
  // provider admin executes the Auth integration; domain DDL remains migrator-owned.
  const body=migration.map(m=>{const managed=m.name.endsWith('_supabase_identity_bridge')||m.name.endsWith('_supabase_account_operations');return `${managed?'RESET ROLE;':''}\n-- Prisma migration ${m.name}; SHA256 ${m.checksum}\n${m.sql}\n${managed?'SET LOCAL ROLE renewrelay_migrator;':''}\nINSERT INTO public._prisma_migrations (id,checksum,finished_at,migration_name,applied_steps_count) VALUES (gen_random_uuid()::text,${quote(m.checksum)},now(),${quote(m.name)},1);`;}).join('\n');
  const grants=await readFile(resolve(root,'packages/db/grant-runtime.sql'),'utf8');
  const hardening=`
ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public._prisma_migrations FORCE ROW LEVEL SECURITY;
CREATE POLICY migration_owner ON public._prisma_migrations TO renewrelay_migrator USING(true) WITH CHECK(true);
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_workspace(), public.current_actor() TO renewrelay_app, renewrelay_auth, renewrelay_worker, renewrelay_identity_bridge;
-- Private routines revoke PUBLIC before ownership transfer; no browser grants exist.
RESET ROLE;
-- Only this non-public routine can read managed Auth session/user metadata.
REVOKE ALL ON SCHEMA renewrelay_private FROM PUBLIC, anon, authenticated, service_role;
-- Remove the project's automatic public Data API grants for future postgres-owned objects.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, service_role;
`;
  return {sql:preflight+body+'\n'+grants+'\n'+hardening,migrations:migration.map(({name,checksum})=>({name,checksum}))};
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const output=process.argv[2];if(!output)throw new Error('Choose an output SQL path; this command never connects to a database.');
  const result=await hostedBootstrap();await writeFile(output,result.sql,{mode:0o600});
  console.log(JSON.stringify({migrations:result.migrations.length,output,sha256:createHash('sha256').update(result.sql).digest('hex'),executesDatabaseChanges:false}));
}
