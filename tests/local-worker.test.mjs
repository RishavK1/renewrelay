import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('local mail worker refuses hosted app or SMTP/database and non-local environments before starting',()=>{
 for(const override of [{BETTER_AUTH_URL:'https://hosted.example.test'},{SMTP_URL:'smtp://private-user:private-password@relay.example.test'},{WORKER_DATABASE_URL:'postgresql://private-user:private-password@hosted.example.test/db'},{RENEWRELAY_ENV:'production'},{SMTP_URL:'malformed-private-value'}]){
  const result=spawnSync(process.execPath,['scripts/local-worker.mjs'],{encoding:'utf8',env:{...process.env,RENEWRELAY_ENV:'local',BETTER_AUTH_URL:'http://127.0.0.1:3000',SMTP_URL:'smtp://127.0.0.1:1025',WORKER_DATABASE_URL:'postgresql://synthetic@127.0.0.1:5432/local',...override}});
  assert.notEqual(result.status,0);assert.match(result.stderr,/Local worker requires loopback/);assert.doesNotMatch(result.stderr,/private-user|private-password|relay\.example|malformed-private-value/);
 }
});
