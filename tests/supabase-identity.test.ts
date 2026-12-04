import test from "node:test";
import assert from "node:assert/strict";
import { verifySupabaseIdentity, verifySupabaseRecoveryIdentity, type ProviderIdentityVerifier } from "../packages/integrations/supabase-identity";

const userId = "20000000-0000-4000-8000-000000000001", sessionId = "30000000-0000-4000-8000-000000000001";
const issuer = "https://abcdefghijklmnopqrst.supabase.co/auth/v1";
const now = new Date("2026-12-03T06:00:00Z"), seconds = now.getTime() / 1000;
const claims = { sub: userId, session_id: sessionId, iss: issuer, aud: "authenticated", exp: seconds + 300, iat: seconds - 120, amr: [{ method: "password", timestamp: seconds - 3600 }] };
const user = { id: userId, email: "synthetic@example.test", email_confirmed_at: "2026-12-03T04:00:00Z" };
function verifier(value: unknown = claims, profile: typeof user | null = user): ProviderIdentityVerifier {
  return { getClaims: async () => ({ data: { claims: value }, error: null }), getUser: async () => ({ data: { user: profile }, error: null }) };
}

test("Supabase verified identity binds provider user and session without using JWT refresh time as fresh-login proof", async () => {
  assert.deepEqual(await verifySupabaseIdentity(verifier(), issuer, "synthetic-token", now), { userId, sessionId });
  assert.deepEqual(await verifySupabaseIdentity(verifier({ ...claims, amr: [{ method: "oauth", timestamp: seconds - 180 }] }), issuer, "synthetic-token", now), { userId, sessionId });
});

test("recovery identity accepts only recovery proof and cannot authorize normal routes",async()=>{
  for(const method of ["recovery","otp"]){
    const recoveryClaims={...claims,amr:[{method,timestamp:seconds-120}]};
    assert.deepEqual(await verifySupabaseRecoveryIdentity(verifier(recoveryClaims),issuer,"synthetic-token",now),{userId,sessionId});
    assert.equal(await verifySupabaseIdentity(verifier(recoveryClaims),issuer,"synthetic-token",now),null);
  }
  assert.equal(await verifySupabaseRecoveryIdentity(verifier(),issuer,"synthetic-token",now),null);
  assert.equal(await verifySupabaseRecoveryIdentity(verifier({...claims,amr:[{method:"recovery",timestamp:seconds-120},{method:"invite",timestamp:seconds-120}]}),issuer,"synthetic-token",now),null);
});

const invalid: [string, unknown][] = [
  ["foreign issuer", { ...claims, iss: "https://foreign.example.test/auth/v1" }],
  ["foreign audience", { ...claims, aud: "service_role" }],
  ["expired JWT", { ...claims, exp: seconds }],
  ["future JWT", { ...claims, iat: seconds + 60 }],
  ["inverted JWT lifetime", { ...claims, exp: seconds + 10, iat: seconds + 10 }],
  ["missing session", { ...claims, session_id: undefined }],
  ["invalid provider ID", { ...claims, sub: "not-a-uuid" }],
  ["anonymous identity", { ...claims, is_anonymous: true }],
  ["no authentication method", { ...claims, amr: [] }],
  ["recovery-only session", { ...claims, amr: [{ method: "recovery", timestamp: seconds - 10 }] }],
  ["mixed recovery session", { ...claims, amr: [...claims.amr, { method: "recovery", timestamp: seconds - 10 }] }],
  ["future authentication method", { ...claims, amr: [{ method: "oauth", timestamp: seconds + 60 }] }],
  ["method after token issue", { ...claims, amr: [{ method: "password", timestamp: seconds - 60 }] }],
];
for (const [name, value] of invalid) test(`Supabase rejects ${name} before identity lookup`, async () => {
  assert.equal(await verifySupabaseIdentity(verifier(value), issuer, "synthetic-token", now), null);
});
test("Supabase rejects missing, oversized, unverified, removed and mismatched identities", async () => {
  assert.equal(await verifySupabaseIdentity(verifier(), issuer, "", now), null);
  assert.equal(await verifySupabaseIdentity(verifier(), issuer, "x".repeat(32769), now), null);
  assert.equal(await verifySupabaseIdentity(verifier(claims, null), issuer, "synthetic-token", now), null);
  assert.equal(await verifySupabaseIdentity(verifier(claims, { ...user, id: sessionId }), issuer, "synthetic-token", now), null);
  assert.equal(await verifySupabaseIdentity(verifier(claims, { ...user, email_confirmed_at: "" }), issuer, "synthetic-token", now), null);
});
test("Supabase provider rejection fails closed; provider outage remains an unavailable error", async () => {
  const rejected: ProviderIdentityVerifier = { ...verifier(), getClaims: async () => ({ data: null, error: { status: 401 } }) };
  assert.equal(await verifySupabaseIdentity(rejected, issuer, "synthetic-token", now), null);
  const unavailable: ProviderIdentityVerifier = { ...verifier(), getUser: async () => ({ data: { user: null }, error: { status: 503 } }) };
  await assert.rejects(() => verifySupabaseIdentity(unavailable, issuer, "synthetic-token", now), error => error instanceof Error && !error.message.includes("synthetic-token") && "status" in error && error.status === 503);
  const invalidJwt: ProviderIdentityVerifier = { ...verifier(), getClaims: async () => { throw Object.assign(new Error("Private token content"), { status: 400 }); } };
  assert.equal(await verifySupabaseIdentity(invalidJwt, issuer, "synthetic-token", now), null);
  const network: ProviderIdentityVerifier = { ...verifier(), getUser: async () => { throw new Error("Private upstream content"); } };
  await assert.rejects(() => verifySupabaseIdentity(network, issuer, "synthetic-token", now), error => error instanceof Error && !error.message.includes("Private") && "status" in error && error.status === 503);
});
