import type { AccountAccess, DeletionEligibility } from "./contracts";
import type { z } from "zod";
import type { revokeSessionsInput } from "./contracts";
export function canSecureAccount(access: AccountAccess) { return access.recentAuth; }
export function endsKnownSession(input: z.infer<typeof revokeSessionsInput>, currentSessionId: string | null) { return "all" in input || currentSessionId !== null && input.sessionId === currentSessionId; }
export function canRetryRevoke(input: z.infer<typeof revokeSessionsInput>, currentSessionId: string | null) { return "sessionId" in input && currentSessionId !== null && input.sessionId !== currentSessionId; }
export function canDeleteAccount(access: AccountAccess, eligibility: DeletionEligibility | null) { return canSecureAccount(access) && !!eligibility?.eligible && eligibility.retainedMemberships === 0; }
export function eventLabel(event: string) { return ({ "sessions.revoked": "Sessions revoked", "password.reset": "Password reset", } as Record<string, string>)[event] ?? "Account security event"; }
