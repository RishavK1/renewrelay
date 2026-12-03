import { z } from "zod";
import { createClient, page, uuid, version } from "../../../../packages/contracts/api";
import type { ClientCreateAction, ClientCreateResult, ClientDraft } from "../../../../packages/ui/clients/contracts";
import type { DecisionFailure } from "../../../../packages/ui/decisions/contracts";
import { confirmSession } from "../auth/login-action";
export const clientView = createClient.extend({ id: uuid, version, archivedAt: z.iso.datetime({ offset: true }).nullable() });
const clientPage = z.object({ items: z.array(clientView).max(100), nextCursor: uuid.nullable() });
export type ClientPage = z.infer<typeof clientPage>;
const texts: Record<string, string> = {
  unauthenticated: "Your session has ended or changed. Log in again.",
  mfa_required: "Verify your authenticator before using administrator access.",
  email_unverified: "Verify your email address to continue.",
  not_found: "This workspace is no longer available to your account.",
  workspace_deleting: "This workspace is scheduled for deletion.",
  workspace_read_only: "This workspace currently permits reading only. Adding clients is unavailable.",
  forbidden: "Your account cannot perform this action.",
  temporarily_unavailable: "Clients couldn’t be loaded. Try again shortly.",
  session_unconfirmed: "We couldn’t confirm your session. Check your connection and retry.",
};
function failure(code: string): DecisionFailure { return { status: "error", code, message: texts[code] ?? texts.temporarily_unavailable! }; }
async function apiFailure(response: Response, value: unknown): Promise<DecisionFailure> {
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After") ?? 60);
    return { status: "error", code: "rate_limited", message: "Too many requests. Wait before retrying.", retryAfterSeconds: Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60 };
  }
  const error = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
  const code = response.status === 401 ? "unauthenticated" : error.success && Object.hasOwn(texts, error.data.error.code) ? error.data.error.code : "temporarily_unavailable";
  return failure(code);
}
export function clientListAction(userId: string, workspaceId: string) {
  return async (after: string | undefined, abort: AbortSignal): Promise<{ status: "success"; page: ClientPage } | DecisionFailure> => {
    const parsed = page.safeParse({ limit: "25", ...(after ? { after } : {}) });
    if (!uuid.safeParse(workspaceId).success || !parsed.success) return failure("not_found");
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(userId, signal)) return failure("unauthenticated");
      const response = await fetch(`/api/v1/workspaces/${workspaceId}/clients?${new URLSearchParams({ limit: "25", ...(after ? { after } : {}) })}`, { credentials: "same-origin", cache: "no-store", signal, headers: { "X-RenewRelay-Identity": userId } });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return failure("unauthenticated");
      if (!response.ok) return apiFailure(response, value);
      const result = z.object({ data: clientPage }).safeParse(value);
      if (!result.success) return failure("temporarily_unavailable");
      const { items, nextCursor } = result.data.data;
      if (items.length > 25 || items.some((row, i) => row.id <= (i ? items[i - 1]!.id : after ?? "")) || (nextCursor !== null && nextCursor !== items.at(-1)?.id)) return failure("temporarily_unavailable");
      return { status: "success", page: result.data.data };
    } catch { return failure("session_unconfirmed"); }
  };
}
const unknown = (): Extract<ClientCreateResult, { status: "error" }> => ({ status: "error", code: "connection_error", message: "The client result couldn’t be confirmed. Retry the same request. If you leave or refresh this page, check the client list before adding again." });
export function clientCreateAction(userId: string, workspaceId: string): ClientCreateAction {
  let attempt: { draft: ClientDraft; key: string; uncertain: boolean } | null = null;
  let busy = false;
  return async (draft, abort) => {
    const parsed = createClient.safeParse(draft);
    if (!uuid.safeParse(workspaceId).success) return { ...failure("not_found") };
    if (!parsed.success) return { status: "error", code: "invalid_request", message: "Enter a client name of 1–120 characters.", fieldErrors: { name: ["Enter a client name of 1–120 characters."] } };
    if (attempt && attempt.draft.name !== parsed.data.name) return { status: "error", code: "idempotency_conflict", message: "Resolve the earlier request before changing the client name." };
    if (busy) return unknown();
    busy = true;
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(userId, signal)) return attempt?.uncertain ? { ...unknown(), recovery: "/login" } : { ...failure("unauthenticated"), recovery: "/login" };
      attempt ??= { draft: parsed.data, key: crypto.randomUUID(), uncertain: false };
      const wasUncertain = attempt.uncertain; attempt.uncertain = true;
      const response = await fetch(`/api/v1/workspaces/${workspaceId}/clients`, { method: "POST", credentials: "same-origin", cache: "no-store", signal, headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key, "X-RenewRelay-Identity": userId }, body: JSON.stringify(attempt.draft) });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return { ...unknown(), recovery: "/login" };
      if (response.ok) {
        const result = z.object({ data: clientView }).safeParse(value);
        if (!result.success || result.data.data.name !== attempt.draft.name || result.data.data.archivedAt !== null) return unknown();
        attempt = null; return { status: "success", client: result.data.data };
      }
      if (response.status >= 500) return unknown();
      const error = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
      if (error.success && error.data.error.code === "idempotency_conflict") return { status: "error", code: "idempotency_conflict", message: "This request conflicts with an earlier attempt. Check the client list before starting again." };
      const rejected = await apiFailure(response, value);
      const recovery = rejected.code === "unauthenticated" ? "/login" : rejected.code === "email_unverified" ? "/check-email" : rejected.code === "mfa_required" ? "/setup-authenticator" : undefined;
      if (wasUncertain) return { ...unknown(), recovery, retryAfterSeconds: rejected.retryAfterSeconds };
      attempt = null;
      if (response.status === 400 && error.success && error.data.error.code === "invalid_request") return { status: "error", code: "invalid_request", message: "Check the client name.", fieldErrors: { name: ["Use a name of 1–120 characters."] } };
      return { ...rejected, recovery };
    } catch { return unknown(); } finally { busy = false; }
  };
}
