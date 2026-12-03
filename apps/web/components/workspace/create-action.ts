import { z } from "zod";
import { createWorkspace } from "../../../../packages/contracts/api";
import type { WorkspaceCreateAction, WorkspaceCreateResult, WorkspaceDraft } from "../../../../packages/ui/workspace/contracts";
import { confirmSession } from "../auth/login-action";
import { workspaceView } from "./workspace-action";

type Failure = Extract<WorkspaceCreateResult, { status: "error" }>;
type Attempt = { draft: WorkspaceDraft; key: string; uncertain: boolean };
const unknown = (): Failure => ({ status: "error", code: "connection_error", message: "The workspace result couldn’t be confirmed. Retry this same request before changing your details. If you leave this page, check your workspace list before creating again." });

/** One in-memory attempt per identity/form. Never regenerate a key for an unknown write. */
export function createWorkspaceAction(userId: string): WorkspaceCreateAction {
  let attempt: Attempt | null = null;
  let busy = false;
  return async (draft, abort) => {
    const parsed = createWorkspace.safeParse(draft);
    if (!parsed.success) return { status: "error", code: "invalid_request", message: "Enter a workspace name and a valid business timezone.", fieldErrors: { name: ["Use a name of 1–120 characters."], timezone: ["Choose a valid timezone."] } };
    if (attempt && JSON.stringify(attempt.draft) !== JSON.stringify(parsed.data)) return { status: "error", code: "idempotency_conflict", message: "The earlier request must be resolved before changing these details. Return to your account or check your workspaces." };
    if (busy) return unknown();
    busy = true;
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(userId, signal)) return attempt?.uncertain ? { ...unknown(), recovery: "login" }
        : { status: "error", code: "unauthenticated", message: "Your session has ended or changed. Log in again.", recovery: "login" };
      attempt ??= { draft: parsed.data, key: crypto.randomUUID(), uncertain: false };
      const wasUncertain = attempt.uncertain;
      // The request may commit even if its response is lost or the browser aborts.
      attempt.uncertain = true;
      const response = await fetch("/api/v1/workspaces", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal,
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key, "X-RenewRelay-Identity": userId },
        body: JSON.stringify(attempt.draft),
      });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return { ...unknown(), recovery: "login" };
      if (response.ok) {
        const result = z.object({ data: workspaceView }).safeParse(value);
        if (!result.success || result.data.data.role !== "owner" || result.data.data.name !== attempt.draft.name || result.data.data.timezone !== attempt.draft.timezone) return unknown();
        attempt.uncertain = false;
        return { status: "success", workspace: result.data.data };
      }
      const envelope = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
      const code = envelope.success ? envelope.data.error.code : "internal_error";
      if (response.status >= 500) return unknown();
      if (code === "idempotency_conflict") return { status: "error", code, message: "This request conflicts with an earlier attempt. Check your workspaces before starting again." };
      const recovery = response.status === 401 ? "login" : code === "email_unverified" ? "check-email" : code === "mfa_required" ? "setup-authenticator" : undefined;
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After") ?? 60);
        if (!wasUncertain) attempt = null;
        return { status: "error", code: wasUncertain ? "connection_error" : "rate_limited", message: wasUncertain ? "Wait, then retry the same workspace request." : "Too many requests. Wait before creating a workspace.", retryAfterSeconds: Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60 };
      }
      if (wasUncertain) return { ...unknown(), recovery };
      attempt = null;
      if (recovery) return { status: "error", code: recovery === "login" ? "unauthenticated" : code, message: recovery === "login" ? "Your session has ended or changed. Log in again." : code === "mfa_required" ? "Set up and verify your authenticator before creating a workspace." : "Verify your email address before creating a workspace.", recovery };
      if (response.status === 400 && code === "invalid_request") return { status: "error", code, message: "Check the workspace name and timezone.", fieldErrors: { name: ["Use a name of 1–120 characters."], timezone: ["Choose a valid business timezone."] } };
      return { status: "error", code: "creation_denied", message: "The workspace could not be created. Return to your account and try again." };
    } catch {
      return unknown();
    } finally { busy = false; }
  };
}
