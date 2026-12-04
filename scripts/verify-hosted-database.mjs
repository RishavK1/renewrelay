import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import {openDatabase} from '../packages/db/database.ts';
import {webConfig,workerConfig} from '../packages/contracts/environment.ts';
import {assertReady} from '../packages/operations/readiness.ts';

// Explicit hosted configuration only; never inherits/falls back to the local DB.
const env=dotenv.parse(await readFile(process.argv[2]??'.env.supabase.local'));
const web=webConfig(env),worker=workerConfig(env);
assert.ok(web.SUPABASE_PROJECT_REF,'Pin the intended Supabase project.');
const sources=[['app',web.DATABASE_URL],['auth',web.AUTH_DATABASE_URL],['worker',worker.WORKER_DATABASE_URL]];
try {
  for(const [name,url] of sources){
    const db=openDatabase(url,1);
    try{
      const [role]=await db.$queryRaw`SELECT current_user AS name,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user`;
      assert.equal(role.name,'renewrelay_'+name);
      assert.ok(!role.rolsuper&&!role.rolbypassrls&&!role.rolcreaterole&&!role.rolcreatedb);
      const [boundary]=await db.$queryRaw`SELECT
        NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)) AS rls,
        has_table_privilege(current_user,(SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='auth' AND c.relname='users'),'SELECT') AS managed_auth_read`;
      assert.equal(boundary.rls,true);
      assert.equal(boundary.managed_auth_read,false);
      if(name!=='auth'){
        const [visibility]=await db.$queryRaw`SELECT count(*) AS visible_workspaces FROM workspaces`;
        assert.equal(Number(visibility.visible_workspaces),0);
      }
      if(name==='app')await assertReady(db);
      if(name==='auth'){
        const [access]=await db.$queryRaw`SELECT has_function_privilege(current_user,'renewrelay_private.identity_context(uuid,uuid)','EXECUTE') AS permitted`;
        assert.equal(access.permitted,true);
      }
      console.log(JSON.stringify({role:name,status:'PASS',scope:'Read-only hosted Prisma connection, restricted role, forced RLS and empty actor context'}));
    }finally{await db.$disconnect();}
  }
}catch(error){
  // Never print connection strings or raw driver/provider error messages.
  console.error(JSON.stringify({status:'FAIL',code:error?.code??error?.name??'UnknownError',databaseCode:error?.meta?.driverAdapterError?.cause?.originalCode,permission:error?.meta?.driverAdapterError?.cause?.originalMessage?.match(/^permission denied for [a-z_ ]+$/)?.[0]}));
  process.exitCode=1;
}
