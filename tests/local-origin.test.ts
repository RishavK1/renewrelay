import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalLocalPage } from '../packages/operations/local-origin';
const canonical = 'http://127.0.0.1:3000';
test('local HTML aliases converge before authentication and preserve route context', () => {
  for (const host of ['localhost', '[::1]']) for (const method of ['GET', 'HEAD']) {
    assert.equal(canonicalLocalPage(`http://${host}:3000/login?reauth=1`, method, 'local', canonical)?.href, canonical+'/login?reauth=1');
  }
});
test('canonicalization never accepts arbitrary hosts, ports or mutation requests', () => {
  for (const url of [canonical+'/login','https://localhost:3000/login','http://localhost:3001/login','http://evil.invalid:3000/login','http://localhost.evil.invalid:3000/login','http://localhost:3000/api/auth/sign-in/google','http://user@localhost:3000/login','invalid']) {
    assert.equal(canonicalLocalPage(url,'GET','local',canonical),null);
  }
  for (const method of ['POST','PUT','PATCH','DELETE']) assert.equal(canonicalLocalPage('http://localhost:3000/login',method,'local',canonical),null);
  for (const env of ['production','staging',undefined]) assert.equal(canonicalLocalPage('http://localhost:3000/login','GET',env,canonical),null);
  assert.equal(canonicalLocalPage('http://localhost:3000/login','GET','local','http://evil.invalid:3000'),null);
});
