import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { PrismaClient } from "../db/generated/client";
import { setActor } from "../db/database";
import { DomainError } from "../domain/errors";

const providerId = z.uuid();
const claimsSchema = z.object({
  sub: providerId, session_id: providerId, iss: z.string(),
  aud: z.union([z.literal("authenticated"), z.array(z.string()).refine(v => v.includes("authenticated"))]),
  exp: z.number().int(), iat: z.number().int(),
  amr: z.array(z.object({ method: z.string(), timestamp: z.number().int() })).default([]),
  is_anonymous: z.boolean().optional(),
});
const profileSchema = z.object({
  id: providerId, email: z.email(), emailVerified: z.literal(true), name: z.string().min(1).max(120),
  sessionId: providerId, createdAt: z.date(), expiresAt: z.date(),
});
export type HostedIdentitySession = {
  user: { id: string; email: string; emailVerified: true; name: string };
  session: { id: string; userId: string; createdAt: Date; expiresAt: Date };
};
export type VerifiedProviderIdentity = { userId: string; sessionId: string };
export type ProviderIdentityVerifier = {
  getClaims(token: string): Promise<{ data: { claims: unknown } | null; error: { status?: number } | null }>;
  getUser(token: string): Promise<{ data: { user: { id: string; email?: string; email_confirmed_at?: string; is_anonymous?: boolean } | null }; error: { status?: number } | null }>;
};

/** No persistent SDK session, global mutable user or privileged API key. */
export function createSupabaseIdentityClient(url: string, publishableKey: string) {
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function providerFailure(error: { status?: number } | null) {
  if (!error) return;
  if (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 422) return;
  throw new DomainError(503, "temporarily_unavailable", "Account verification is temporarily unavailable. Try again shortly.");
}

async function providerCall<T>(run: () => Promise<T>): Promise<T | null> {
  try { return await run(); }
  catch (error) {
    const status = error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : undefined;
    providerFailure({ status });
    return null;
  }
}

/** Claims are trusted only after SDK verification AND a live provider user read.
 * A JWT refresh timestamp is never used as proof of recent sign-in. */
export async function verifySupabaseIdentity(
  client: ProviderIdentityVerifier,
  issuer: string, accessToken: string, now = new Date(),
): Promise<VerifiedProviderIdentity | null> {
  return verifyProviderIdentity(client,issuer,accessToken,now,false);
}
/** Used only after verifyOtp(type=recovery) succeeds; never authorizes app routes. */
export async function verifySupabaseRecoveryIdentity(client:ProviderIdentityVerifier,issuer:string,accessToken:string,now=new Date()){
  return verifyProviderIdentity(client,issuer,accessToken,now,true);
}
async function verifyProviderIdentity(client:ProviderIdentityVerifier,issuer:string,accessToken:string,now:Date,recovery:boolean):Promise<VerifiedProviderIdentity|null>{
  if (!accessToken || accessToken.length > 32_768) return null;
  const claimResult = await providerCall(() => client.getClaims(accessToken));
  if (!claimResult) return null;
  if (claimResult.error) { providerFailure(claimResult.error); return null; }
  const parsed = claimsSchema.safeParse(claimResult.data?.claims);
  if (!parsed.success) return null;
  const claims = parsed.data;
  const seconds = Math.floor(now.getTime() / 1000);
  if (claims.iss !== issuer || claims.exp <= seconds || claims.iat > seconds + 30 || claims.iat >= claims.exp) return null;
  // Recovery/link sessions cannot authorize normal account or workspace actions.
  if (claims.is_anonymous || claims.amr.some(v => ["anonymous", "invite",...(!recovery?["recovery"]:[])].includes(v.method))) return null;
  if (!claims.amr.some(v => (recovery?["recovery","otp"]:["password", "oauth"]).includes(v.method) && v.timestamp >= 0 && v.timestamp <= Math.min(seconds, claims.iat) + 30)) return null;
  const userResult = await providerCall(() => client.getUser(accessToken));
  if (!userResult) return null;
  if (userResult.error) { providerFailure(userResult.error); return null; }
  const user = userResult.data.user;
  if (!user || user.is_anonymous || user.id !== claims.sub || !user.email_confirmed_at || !z.email().safeParse(user.email).success) return null;
  return { userId: user.id, sessionId: claims.session_id };
}

/** Only verified provider IDs reach the private, parameterized database reader. */
export async function lookupSupabaseIdentity(db: PrismaClient, verified: VerifiedProviderIdentity, now = new Date()): Promise<HostedIdentitySession | null> {
  if (!providerId.safeParse(verified.userId).success || !providerId.safeParse(verified.sessionId).success) return null;
  return db.$transaction(async tx => {
    await setActor(tx, verified.userId);
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT * FROM renewrelay_private.identity_context(${verified.userId}::uuid, ${verified.sessionId}::uuid)
    `;
    if (rows.length !== 1) return null;
    const parsed = profileSchema.safeParse(rows[0]);
    if (!parsed.success) throw new DomainError(503, "temporarily_unavailable", "Account verification is temporarily unavailable. Try again shortly.");
    const row = parsed.data;
    if (row.id !== verified.userId || row.sessionId !== verified.sessionId || row.createdAt > now || row.expiresAt <= now) return null;
    return {
      user: { id: row.id, email: row.email.toLowerCase(), emailVerified: true, name: row.name },
      session: { id: row.sessionId, userId: row.id, createdAt: row.createdAt, expiresAt: row.expiresAt },
    };
  });
}
