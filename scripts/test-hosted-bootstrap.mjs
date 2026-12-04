import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout} from 'node:timers/promises';
import {hostedBootstrap} from './hosted-bootstrap.mjs';

// No host ports, no network, no credentials and no persistent volume.
const container = `renewrelay-hosted-test-${randomUUID()}`;
const docker = args => execFileSync('docker', args, {encoding:'utf8',stdio:['pipe','pipe','pipe']});
const sql = (input,user='postgres') => execFileSync('docker',['exec','-i',container,'psql','-U',user,'-d','postgres','-v','ON_ERROR_STOP=1','-1','-f','-'],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']});
let started = false;
try {
  docker(['run','-d','--rm','--network','none','--name',container,'-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_USER=supabase_admin','postgres:17.12']);
  started = true;
  let ready = false;
  for(let attempt=0;attempt<60;attempt++) {
    try {docker(['exec',container,'pg_isready','-U','supabase_admin']);ready=true;break;} catch {await setTimeout(500);}
  }
  if(!ready) throw new Error('Isolated PostgreSQL did not become ready.');
  sql(`CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE CREATEDB BYPASSRLS;
    ALTER DATABASE postgres OWNER TO postgres;
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,created_at timestamptz,updated_at timestamptz,banned_until timestamptz,deleted_at timestamptz,raw_user_meta_data jsonb,encrypted_password text);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,created_at timestamptz,updated_at timestamptz,not_after timestamptz,refresh_token_hmac_key text,user_agent text,ip inet);
    CREATE TABLE auth.identities(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,provider text,provider_id text,created_at timestamptz,updated_at timestamptz);
    ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
    ALTER SCHEMA auth OWNER TO supabase_admin;
    ALTER TABLE auth.users OWNER TO supabase_admin; ALTER TABLE auth.sessions OWNER TO supabase_admin; ALTER TABLE auth.identities OWNER TO supabase_admin;
    GRANT USAGE ON SCHEMA auth TO postgres;
    GRANT ALL ON auth.users,auth.sessions,auth.identities TO postgres;
    GRANT SELECT ON auth.users,auth.sessions,auth.identities TO postgres WITH GRANT OPTION;`, 'supabase_admin');
  const bootstrap=await hostedBootstrap();
  sql(bootstrap.sql);
  // verify.sql controls its own rollback; -1 is intentionally omitted here.
  execFileSync('docker',['exec','-i',container,'psql','-U','postgres','-v','ON_ERROR_STOP=1'],{input:await readFile('packages/db/hosted/verify.sql','utf8'),encoding:'utf8',stdio:['pipe','pipe','pipe']});
  const rows=sql(`SELECT json_build_object('migrations',(select count(*) from public._prisma_migrations),'remaining_users',(select count(*) from auth.users),'remaining_workspaces',(select count(*) from public.workspaces));`);
  if(!rows.includes('"remaining_users" : 0') || !rows.includes('"remaining_workspaces" : 0')) throw new Error('Disposable fixtures were not rolled back.');
  console.log(JSON.stringify({status:'PASS',postgres:'17.12',scope:'Synthetic managed-Auth schema; not provider HTTP acceptance',migrations:bootstrap.migrations.length,rolledBackFixtures:true}));
} catch(error) {
  // Migration/test SQL contains no secrets. Include the database failure for repair.
  console.error(error.stderr?.toString() || error.message);
  process.exitCode=1;
} finally {
  if(started) docker(['stop',container]);
}
