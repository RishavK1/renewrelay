import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { authCookies } from "./identity-helpers.mjs";

export async function loginScenarios(t, { api, db, origin, email, password }) {
  const cookieHeaders = cookie => ({ Cookie: cookie });
  async function expect(response, status) { assert.equal(response.status, status); return response.json(); }
  const login = async (address = email, secret = password) => api("/api/auth/sign-in/email", { email: address, password: secret });
  const getSession = async cookie => (await api("/api/auth/get-session", undefined, cookieHeaders(cookie))).json();
  const signout = cookie => api("/api/auth/sign-out", {}, cookieHeaders(cookie));
  await t.test("login blocks unverified/wrong credentials and server landing requires an actual session", async () => {
    assert.equal((await login(email, "Incorrect-synthetic-passphrase")).status, 401);
    const unknown = await login(`unknown-login-${randomUUID()}@example.test`);
    assert.equal(unknown.status, 401);
    const unverified = await db.user.findFirstOrThrow({ where: { emailVerified: false } });
    const blocked = await login(unverified.email);
    assert.equal(blocked.status, 403); assert.equal((await blocked.json()).code, "EMAIL_NOT_VERIFIED");
    const absent = await api("/auth-complete?mfaVerified=true");
    assert.equal(absent.status, 307); assert.equal(absent.headers.get("location"), "/login");
    const malformed = await api("/auth-complete", undefined, { Cookie: "better-auth.session_token=forged" });
    assert.equal(malformed.status, 307);
    const signedIn = await login(); const body = await expect(signedIn, 200);
    const cookie = authCookies(signedIn); assert.ok(cookie);
    const setCookie = signedIn.headers.getSetCookie().find(value => value.includes("session_token="));
    assert.ok(/HttpOnly/i.test(setCookie)); assert.ok(/SameSite=Lax/i.test(setCookie)); assert.ok(!/;\s*Domain=/i.test(setCookie));
    assert.equal((await getSession(cookie)).user.id, body.user.id);
    const landing = await api("/workspaces", undefined, cookieHeaders(cookie));
    assert.equal(landing.status, 200); assert.match(landing.headers.get("content-security-policy"), /nonce-/);
    const html = await landing.text(); assert.ok(!html.includes(body.token));
    assert.ok(!html.includes("totpURI") && !html.includes("backupCodes"));
    assert.equal((await api("/login", undefined, cookieHeaders(cookie))).headers.get("location"), "/workspaces");
    assert.equal((await api("/", undefined, cookieHeaders(cookie))).headers.get("location"), "/workspaces");
    assert.equal((await api("/signup", undefined, cookieHeaders(cookie))).headers.get("location"), "/workspaces");
  });




  await t.test("retired authenticator endpoints cannot create secrets or bypass normal login", async () => {
    const signed=await login(); await expect(signed,200); const cookie=authCookies(signed);
    for(const action of ['enable','verify-totp','verify-backup-code','generate-backup-codes','get-totp-uri','disable']){
      const response=await api('/api/auth/two-factor/'+action,{password,code:'000000'},cookieHeaders(cookie));
      assert.equal(response.status,404);assert.equal((await response.json()).error.code,'not_found');
    }
    const current=await getSession(cookie);assert.equal(current.user.emailVerified,true);
    assert.ok(!('twoFactorEnabled' in current.user));assert.ok(!('mfaVerifiedAt' in current.session));
    for(const route of ['/two-factor','/setup-authenticator','/account/recovery-codes'])assert.equal((await api(route,undefined,cookieHeaders(cookie))).headers.get('location'),'/login');
    const before=await db.session.findUniqueOrThrow({where:{id:current.session.id}});
    await db.session.update({where:{id:before.id},data:{createdAt:new Date(Date.now()-660000)}});
    assert.equal((await api('/api/v1/account/sessions/revoke',{all:true}, {...cookieHeaders(cookie),'Idempotency-Key':randomUUID()})).status,403);
    assert.equal((await api('/login?reauth=1',undefined,cookieHeaders(cookie))).status,200);
    await signout(cookie);
  });
  await t.test("sign-out must not report success if database revocation fails", async () => {
    const failureEmail = `logout-failure-${randomUUID()}@example.test`;
    // Fixture-only creation uses real password signup, then verifies via admin so no
    // external inbox or account is involved in this database-failure regression.
    await expect(await api("/api/auth/sign-up/email", { name: "Synthetic logout failure", email: failureEmail, password }), 200);
    await db.user.update({ where: { email: failureEmail }, data: { emailVerified: true } });
    const signedIn = await login(failureEmail); await expect(signedIn, 200);
    const cookie = authCookies(signedIn);
    await db.$executeRaw`CREATE FUNCTION rr_test_reject_session_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM auth_users WHERE id = OLD."userId" AND email LIKE 'logout-failure-%@example.test') THEN RAISE EXCEPTION 'Synthetic session deletion failure'; END IF; RETURN OLD; END; $$`;
    await db.$executeRaw`CREATE TRIGGER rr_test_delete_failure BEFORE DELETE ON auth_sessions FOR EACH ROW EXECUTE FUNCTION rr_test_reject_session_delete()`;
    try {
      assert.equal((await signout(cookie)).status, 500);
      assert.ok(await getSession(cookie), "Failed revocation must not be mistaken for a revoked session");
    } finally {
      await db.$executeRaw`DROP TRIGGER rr_test_delete_failure ON auth_sessions`;
      await db.$executeRaw`DROP FUNCTION rr_test_reject_session_delete()`;
    }
    await expect(await signout(cookie), 200);
    assert.equal(await getSession(cookie), null);
    assert.equal((await api("/auth-complete", undefined, cookieHeaders(cookie))).status, 307);
  });
  assert.ok(origin.startsWith("http://127.0.0.1:"));
}
