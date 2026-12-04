// Real registration route and restricted PostgreSQL rate counters. Identity
// acceptance is synthetic: this never sends mail or contacts a hosted provider.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { openDatabase } from '../packages/db/database.ts';

const url = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
assert.match(url.pathname, /^\/renewrelay_audit_burst_\d+$/);
const db = openDatabase(url.href);
const origin = 'http://127.0.0.1:3563';
const provider = 'https://abcdefghijklmnopqrst.supabase.co';
const originalFetch = globalThis.fetch;
const originalRuntime = globalThis.renewRelayRuntime;
let providerCalls = 0;
const acceptedEmails = new Set();
globalThis.fetch = async (input, init) => {
  const target = new URL(String(input));
  assert.equal(target.origin, provider, 'No external network permitted');
  assert.equal(target.pathname, '/auth/v1/signup');
  const body = JSON.parse(String(init?.body));
  providerCalls++;
  acceptedEmails.add(body.email);
  return Response.json({ id: randomUUID(), email: body.email, aud: 'authenticated', identities: [] });
};
globalThis.renewRelayRuntime = {
  db, authDb: db, legacyAuth: null, origin,
  trustedIpHeader: 'x-renewrelay-test-client-ip',
  decisionSecret: randomBytes(32).toString('hex'),
  hosted: { url: provider, key: 'sb_publishable_synthetic', project: 'abcdefghijklmnopqrst', origin, google: false },
};
const results = [];
try {
  const { POST } = await import('../apps/web/app/api/auth/[...all]/route.ts');
  const request = (email, ip, headers = {}) => POST(new Request(origin + '/api/auth/sign-up/email', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'x-renewrelay-test-client-ip': ip, ...headers },
    body: JSON.stringify({ name: 'Synthetic burst user', email, password: 'Synthetic-Burst-Only-42!' }),
  }));
  for (const [label, size, sharedIp, sharedEmail] of [
    ['shared-ip-1000', 1000, true, false],
    ['distinct-users-500', 500, false, false],
    ['distinct-users-1000', 1000, false, false],
    ['one-email-1000', 1000, false, true],
  ]) {
    const run = randomUUID();
    const started = performance.now();
    const callsBefore = providerCalls;
    const responses = await Promise.all(Array.from({ length: size }, (_, i) => request(
      `${sharedEmail ? 'one' : i}-${run}@example.test`,
      sharedIp ? '198.18.255.1' : `198.${label === 'distinct-users-500' ? 18 : label === 'distinct-users-1000' ? 19 : 20}.${Math.floor(i / 250)}.${i % 250 + 1}`,
    )));
    const statuses = {};
    for (const response of responses) {
      statuses[response.status] = (statuses[response.status] ?? 0) + 1;
      const body = await response.json();
      assert.ok([200, 429].includes(response.status), `Unexpected status ${response.status}`);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.equal(response.headers.getSetCookie().length, 0, 'Signup must not establish a session');
      if (response.status === 429) {
        assert.equal(body.error.code, 'rate_limited');
        assert.ok(Number(response.headers.get('retry-after')) >= 1);
      } else assert.deepEqual(body, { user: null, token: null });
    }
    const expected = sharedIp ? 60 : sharedEmail ? 3 : size;
    assert.equal(statuses[200], expected, 'Only the configured atomic budget may reach identity acceptance');
    assert.equal(providerCalls - callsBefore, expected);
    results.push({ label, requests: size, launchedConcurrently: true, statuses, syntheticProviderCalls: expected, durationMs: Math.round(performance.now() - started) });
  }
  const before = providerCalls;
  const forged = await request('forged@example.test', '198.18.255.1', { 'x-forwarded-for': '203.0.113.9' });
  assert.equal(forged.status, 429, 'Untrusted forwarded header cannot evade the shared-IP budget');
  assert.equal(providerCalls, before);
  assert.equal(acceptedEmails.size, 1561);
  // Protected HTML can trigger provider refresh before its page handler runs.
  // Malformed cookies must still consume that shared budget before parsing.
  const envNames = ['SUPABASE_PROJECT_REF', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'BETTER_AUTH_URL', 'RR_TEST_LEGACY_AUTH'];
  const savedEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, { SUPABASE_PROJECT_REF: 'abcdefghijklmnopqrst', SUPABASE_URL: provider, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic', BETTER_AUTH_URL: origin, RR_TEST_LEGACY_AUTH: 'false' });
    const { NextRequest } = await import('next/server.js');
    const { proxy } = await import('../apps/web/proxy.ts');
    const cookie = 'sb-abcdefghijklmnopqrst-auth-token=first; sb-abcdefghijklmnopqrst-auth-token=second';
    const make = path => new NextRequest(origin + path, { headers: { cookie, 'x-renewrelay-test-client-ip': '198.18.254.1' } });
    const rejected = await Promise.all(Array.from({ length: 600 }, () => proxy(make('/account'))));
    assert.ok(rejected.every(response => response.status === 307));
    const limited = await proxy(make('/workspaces'));
    assert.equal(limited.status, 429, 'HTML refresh cannot bypass the pre-provider session budget');
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.equal(providerCalls, before);
  } finally {
    for (const name of envNames) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name];
    }
  }
  console.log('REGISTRATION_BURST_RESULT ' + JSON.stringify({ results, forgedForwardedHeaderDenied: true, htmlRefreshBudgetVerified: true, limitations: ['Direct real route invocation, not TCP/edge HTTP load', 'Local restricted PostgreSQL pool; fake provider performs no hashing, email or hosted Auth work', 'Does not certify 1000 real hosted signups or deployed capacity'] }));
} finally {
  globalThis.fetch = originalFetch;
  if (originalRuntime === undefined) delete globalThis.renewRelayRuntime;
  else globalThis.renewRelayRuntime = originalRuntime;
  await db.$disconnect();
}
