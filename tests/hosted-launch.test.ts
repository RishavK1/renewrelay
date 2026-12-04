import test from "node:test";
import assert from "node:assert/strict";
import {hostedLaunch} from "../packages/operations/hosted-launch";

const project="abcdefghijklmnopqrst";
const db=(role:string)=>`postgresql://${role}.${project}:synthetic@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`;
const input={SUPABASE_PROJECT_REF:project,SUPABASE_URL:`https://${project}.supabase.co`,SUPABASE_PUBLISHABLE_KEY:"sb_publishable_synthetic",BETTER_AUTH_URL:"http://127.0.0.1:3000",BETTER_AUTH_SECRET:"s".repeat(40),INVITE_ENCRYPTION_KEY:"A".repeat(43),SMTP_URL:"smtp://127.0.0.1:1025",MAIL_FROM:"synthetic@example.test",DATABASE_URL:db("renewrelay_app"),AUTH_DATABASE_URL:db("renewrelay_auth"),WORKER_DATABASE_URL:db("renewrelay_worker"),SUPABASE_ACCESS_TOKEN:"management-must-not-inherit",MIGRATION_DATABASE_URL:"migration-must-not-inherit",OUTBOUND_MAIL_ENABLED:"false"};
test("hosted web launch strips management, migration, worker and inherited credentials",()=>{
  const launch=hostedLaunch("start",input,{PATH:"synthetic-path",SUPABASE_ACCESS_TOKEN:"inherited-secret",NODE_OPTIONS:"--inspect",UNRELATED_SECRET:"unrelated"});
  assert.deepEqual(launch.args.slice(-4),["--hostname","127.0.0.1","--port","3000"]);
  for(const key of ["SUPABASE_ACCESS_TOKEN","MIGRATION_DATABASE_URL","WORKER_DATABASE_URL","NODE_OPTIONS","UNRELATED_SECRET"])assert.equal(launch.env[key],undefined);
  assert.equal(launch.env.PATH,"synthetic-path");assert.equal(launch.env.DATABASE_URL,input.DATABASE_URL);
});
test("hosted worker launch retains disabled outbound and excludes web credentials",()=>{
  const launch=hostedLaunch("worker",input,{});
  assert.equal(launch.env.OUTBOUND_MAIL_ENABLED,"false");assert.equal(launch.env.WORKER_DATABASE_URL,input.WORKER_DATABASE_URL);
  assert.equal(launch.env.AUTH_DATABASE_URL,undefined);assert.equal(launch.env.DATABASE_URL,undefined);assert.equal(launch.env.BETTER_AUTH_SECRET,undefined);
});
test("hosted launch rejects missing pins, loopback database fallback and legacy fixtures",()=>{
  for(const change of [{SUPABASE_PROJECT_REF:undefined},{RR_TEST_LEGACY_AUTH:"true"},{DATABASE_URL:"postgresql://renewrelay_app:synthetic@127.0.0.1/local"},{SUPABASE_URL:"https://foreign.supabase.co"}])assert.throws(()=>hostedLaunch("dev",{...input,...change},{}));
  assert.throws(()=>hostedLaunch("unknown",input,{}));
});
