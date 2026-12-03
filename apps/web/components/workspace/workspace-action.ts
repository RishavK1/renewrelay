import { z } from "zod";
import { createWorkspace, uuid, version } from "../../../../packages/contracts/api";
import type { WorkspaceDirectoryAction, WorkspaceDirectoryResult } from "../../../../packages/ui/workspace/workspace-directory";
import { workspaceListInput } from "../../../../packages/ui/workspace/workspace-directory";
import { confirmSession } from "../auth/login-action";

export const workspaceView = createWorkspace.extend({ id: uuid, version, role: z.enum(["owner", "admin", "member"]) });
export const workspacePage = z.object({ items: z.array(workspaceView).max(100), nextCursor: uuid.nullable() });
const messages: Record<string, string> = {
  unauthenticated: "Your session has ended or changed. Log in again to continue.",
  email_unverified: "Verify your email address to continue.",
  mfa_required: "Set up and verify your authenticator before using administrator access.",
  forbidden: "Your account cannot open this workspace.",
  not_found: "This workspace is no longer available to your account. Refresh your workspaces.",
  workspace_deleting: "This workspace is scheduled for deletion and cannot be opened here.",
  billing_unavailable: "Workspace access couldn’t be confirmed. Try again shortly.",
  temporarily_unavailable: "Workspaces couldn’t be loaded. Try again shortly.",
  session_unconfirmed: "We couldn’t confirm your session. Check your connection and retry.",
};
function failure(code: string): WorkspaceDirectoryResult { return { status: "error", code, message: messages[code] ?? "Workspaces couldn’t be loaded. Try again shortly." }; }

/** Bind both sides of a read to the server-rendered identity. No browser tenant store. */
export function workspaceAction(userId: string): WorkspaceDirectoryAction {
  return async (command, abort) => {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    let path: string;
    if (command.operation === "open") {
      if (!uuid.safeParse(command.workspaceId).success) return failure("not_found");
      path = `/api/v1/workspaces/${command.workspaceId}`;
    } else {
      const parsed = workspaceListInput.safeParse({ limit: String(command.limit), ...(command.after ? { after: command.after } : {}) });
      if (!parsed.success) return failure("invalid_request");
      path = `/api/v1/workspaces?${new URLSearchParams({ limit: String(parsed.data.limit), ...(parsed.data.after ? { after: parsed.data.after } : {}) })}`;
    }
    try {
      if (!await confirmSession(userId, signal)) return failure("unauthenticated");
      const response = await fetch(path, { headers: { "X-RenewRelay-Identity": userId }, credentials: "same-origin", cache: "no-store", signal });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return failure("unauthenticated");
      if (!response.ok) {
        if (response.status === 429) {
          const seconds = Number(response.headers.get("Retry-After") ?? 60);
          return { status: "error", code: "rate_limited", message: "Too many requests. Wait before retrying.", retryAfterSeconds: Number.isFinite(seconds) ? Math.max(1, Math.min(3600, Math.ceil(seconds))) : 60 };
        }
        const envelope = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
        const code = response.status === 401 ? "unauthenticated" : envelope.success ? envelope.data.error.code : "temporarily_unavailable";
        return failure(Object.hasOwn(messages, code) ? code : "temporarily_unavailable");
      }
      const envelope = z.object({ data: z.unknown() }).safeParse(value);
      if (!envelope.success) return failure("temporarily_unavailable");
      if (command.operation === "open") {
        const parsed = workspaceView.safeParse(envelope.data.data);
        return parsed.success && parsed.data.id === command.workspaceId ? { status: "success", operation: "open", workspace: parsed.data } : failure("temporarily_unavailable");
      }
      const parsed = workspacePage.safeParse(envelope.data.data);
      if (!parsed.success) return failure("temporarily_unavailable");
      const { items, nextCursor } = parsed.data;
      if (items.length > command.limit || items.some((row, i) => row.id <= (i ? items[i - 1]!.id : command.after ?? "")) || (nextCursor !== null && nextCursor !== items.at(-1)?.id)) return failure("temporarily_unavailable");
      return { status: "success", operation: "list", page: parsed.data };
    } catch {
      return failure("session_unconfirmed");
    }
  };
}
