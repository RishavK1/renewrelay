import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { authCookies, totp } from "./mfa-helpers.mjs";

export async function resetScenarios(t, { api, db, origin, password, messages, setRejectMail }) {
  const email = `reset-${randomUUID()}@example.test`;
  let userId, cookie, token, key;
  const replacement = "Replacement-synthetic-passphrase-42";
  const request = address => api("/api/auth/request-password-reset", { email: address });
  const reset = (value, newPassword = replacement, headers) => api("/api/auth/reset-password", { token: value, newPassword }, headers);
  const mailToken = () => {
    const message = messages.filter(value => value.to === email && value.text.includes("/reset-password")).at(-1);
    assert.ok(message); assert.match(message.text, /expires in 1 hour and works once/);
    const link = new URL(message.text.match(/https?:\/\/\S+/)[0]);
    assert.equal(link.origin, origin); assert.equal(link.pathname, "/reset-password"); assert.equal(link.search, "");
    return new URLSearchParams(link.hash.slice(1)).get("token");
  };
  await t.test("reset request is generic, recipient-limited across IPs and safe during SMTP failure", async () => {
    const unknown = `no-reset-${randomUUID()}@example.test`;
    const before = messages.length;
    for (let i = 0; i < 3; i++) { const response = await request(unknown); assert.equal(response.status, 200); assert.equal((await response.json()).status, true); }
    assert.equal(messages.length, before);
    assert.equal((await request(unknown.toUpperCase())).status, 429);
    assert.equal((await api("/api/auth/sign-up/email", { name: "Synthetic recovery", email, password })).status, 200);
    userId = (await db.user.update({ where: { email }, data: { emailVerified: true } })).id;
    setRejectMail(true);
    try { const failed = await request(email); assert.equal(failed.status, 200); assert.equal((await failed.json()).status, true); }
    finally { setRejectMail(false); }
    assert.equal((await request(email)).status, 200); token = mailToken();
    const stored = await db.verification.findFirstOrThrow({ where: { identifier: `reset-password:${token}` } });
    assert.ok(stored.expiresAt.getTime() - Date.now() > 3500_000);
    assert.equal((await request(email)).status, 200);
    assert.equal((await request(email.toUpperCase())).status, 429);
  });
  await t.test("reset rejects foreign origins, invalid/expired links and weak passwords without spending a valid token", async () => {
    assert.equal((await reset(token, replacement, { Origin: "https://untrusted.invalid" })).status, 403);
    assert.equal((await reset("invalid_reset_token_1234")).status, 400);
    assert.equal((await reset(token, "short")).status, 400);
    assert.equal((await reset(token, "x".repeat(129))).status, 400);
    assert.ok(await db.verification.findFirst({ where: { identifier: `reset-password:${token}` } }));
    await db.verification.updateMany({ where: { identifier: `reset-password:${token}` }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await reset(token)).status, 400);
    token = mailToken();
    assert.equal((await api("/reset-password")).status, 200);
    assert.match((await api("/reset-password")).headers.get("content-security-policy"), /nonce-/);
  });
  await t.test("reset revokes all sessions, keeps MFA, rejects reuse and requires the new password plus MFA", async () => {
    const login = await api("/api/auth/sign-in/email", { email, password }); cookie = authCookies(login);
    const enabled = await api("/api/auth/two-factor/enable", { password, method: "totp" }, { Cookie: cookie });
    key = new URL((await enabled.json()).totpURI).searchParams.get("secret");
    const confirmed = await api("/api/auth/two-factor/verify-totp", { code: await totp(key) }, { Cookie: cookie }); cookie = authCookies(confirmed);
    assert.ok(await db.session.count({ where: { userId } }));
    const before = await db.account.findFirstOrThrow({ where: { userId, providerId: "credential" } });
    await db.$executeRaw`CREATE FUNCTION rr_test_reset_delete_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM auth_users WHERE id = OLD."userId" AND email LIKE 'reset-%@example.test') THEN RAISE EXCEPTION 'Synthetic reset revocation failure'; END IF; RETURN OLD; END; $$`;
    await db.$executeRaw`CREATE TRIGGER rr_test_reset_failure BEFORE DELETE ON auth_sessions FOR EACH ROW EXECUTE FUNCTION rr_test_reset_delete_failure()`;
    try {
      assert.equal((await reset(token)).status, 500);
      assert.equal((await db.account.findFirstOrThrow({ where: { id: before.id } })).password, before.password);
      assert.ok(await db.verification.findFirst({ where: { identifier: `reset-password:${token}` } }));
      assert.ok(await db.session.count({ where: { userId } }));
    } finally {
      await db.$executeRaw`DROP TRIGGER rr_test_reset_failure ON auth_sessions`;
      await db.$executeRaw`DROP FUNCTION rr_test_reset_delete_failure()`;
    }
    const concurrent = await Promise.all([reset(token), reset(token)]);
    assert.deepEqual(concurrent.map(value => value.status).sort(), [200, 400]);
    assert.equal((await concurrent.find(value => value.status === 200).json()).status, true);
    assert.equal(await db.session.count({ where: { userId } }), 0);
    assert.equal(await (await api("/api/auth/get-session", undefined, { Cookie: cookie })).json(), null);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: userId } })).twoFactorEnabled, true);
    assert.ok(await db.identitySecurityEvent.count({ where: { userId, event: "password.reset" } }));
    assert.equal((await reset(token)).status, 400);
    assert.equal((await api("/api/auth/sign-in/email", { email, password })).status, 401);
    const challenge = await api("/api/auth/sign-in/email", { email, password: replacement }); assert.equal((await challenge.json()).twoFactorRedirect, true);
    const verified = await api("/api/auth/two-factor/verify-totp", { code: await totp(key) }, { Cookie: authCookies(challenge) });
    assert.equal(verified.status, 200);
    await api("/api/auth/sign-out", {}, { Cookie: authCookies(verified) });
  });
  return { token, replacement };
}
