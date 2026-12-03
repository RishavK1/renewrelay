import { z } from "zod";
import { archiveRecord, createContact, updateClient, updateContact, uuid, page } from "../../../../packages/contracts/api";
import type { ClientRecordAction, ClientRecordCommand, ClientRecordResult } from "../../../../packages/ui/clients/contracts";
import { confirmSession } from "../auth/login-action";
import { clientView } from "./client-action";
export const contactView = createContact.extend({ id: uuid, clientId: uuid, version: updateClient.shape.expectedVersion, archivedAt: z.iso.datetime({ offset: true }).nullable() });
const contactsPage = z.object({ items: z.array(contactView).max(25), nextCursor: uuid.nullable() });
export type ContactPage = z.infer<typeof contactsPage>;
const commands = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("client.update"), clientId: uuid, input: updateClient }),
  z.strictObject({ operation: z.literal("contact.create"), clientId: uuid, input: createContact }),
  z.strictObject({ operation: z.literal("contact.update"), clientId: uuid, contactId: uuid, input: updateContact }),
  z.strictObject({ operation: z.literal("client.archive"), clientId: uuid, input: archiveRecord }),
  z.strictObject({ operation: z.literal("contact.archive"), clientId: uuid, contactId: uuid, input: archiveRecord }),
]);
type Failure = Extract<ClientRecordResult, { status: "error" }>;
const messages: Record<string, string> = {
  unauthenticated: "Your account session ended or changed. Log in again.",
  email_unverified: "Verify your email address to continue.", mfa_required: "Verify your authenticator to continue.",
  not_found: "This record is no longer available in this workspace.", forbidden: "Your account cannot change this record.",
  workspace_deleting: "This workspace is scheduled for deletion.", workspace_read_only: "This workspace currently permits reading only. Changes are unavailable.",
  archived: "This record is archived. Reload the latest details.", stale_version: "This record changed. Close this dialog and reload before trying again.",
  client_has_renewals: "Archive this client’s active renewal items before archiving the client.",
  idempotency_conflict: "This request conflicts with an earlier attempt. Check the latest details before starting again.",
  invalid_request: "Check the name and email fields before trying again.",
  temporarily_unavailable: "The records couldn’t be loaded. Try again shortly.",
  session_unconfirmed: "Your session couldn’t be confirmed. Check your connection and retry.",
};
export function recordFailure(code: string): Failure { return { status: "error", code, message: messages[code] ?? messages.temporarily_unavailable! }; }
async function responseFailure(response: Response, value: unknown): Promise<Failure> {
  if (response.status === 429) {
    const seconds = Number(response.headers.get("Retry-After") ?? 60);
    return { status: "error", code: "rate_limited", message: "Too many requests. Wait before retrying.", retryAfterSeconds: Number.isFinite(seconds) ? Math.min(3600, Math.max(1, Math.ceil(seconds))) : 60 };
  }
  const envelope = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
  const code = response.status === 401 ? "unauthenticated" : envelope.success && Object.hasOwn(messages, envelope.data.error.code) ? envelope.data.error.code : "temporarily_unavailable";
  return { ...recordFailure(code), recovery: code === "unauthenticated" ? "/login" : code === "mfa_required" ? "/setup-authenticator" : code === "email_unverified" ? "/check-email" : undefined };
}
export function clientDetailReads(userId: string, workspaceId: string, clientId: string) {
  const base = `/api/v1/workspaces/${workspaceId}/clients/${clientId}`;
  async function get(path: string, abort: AbortSignal) {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    if (!uuid.safeParse(workspaceId).success || !uuid.safeParse(clientId).success) return recordFailure("not_found");
    try {
      if (!await confirmSession(userId, signal)) return recordFailure("unauthenticated");
      const response = await fetch(path, { credentials: "same-origin", cache: "no-store", signal, headers: { "X-RenewRelay-Identity": userId } });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return recordFailure("unauthenticated");
      if (!response.ok) return responseFailure(response, value);
      return { status: "success" as const, value };
    } catch { return recordFailure("session_unconfirmed"); }
  }
  return {
    async client(signal: AbortSignal) {
      const result = await get(base, signal); if (result.status === "error") return result;
      const parsed = z.object({ data: clientView }).safeParse(result.value);
      return parsed.success && parsed.data.data.id === clientId ? { status: "success" as const, client: parsed.data.data } : recordFailure("temporarily_unavailable");
    },
    async contacts(after: string | undefined, signal: AbortSignal) {
      if (!page.safeParse({ limit: "25", ...(after ? { after } : {}) }).success) return recordFailure("invalid_request");
      const result = await get(`${base}/contacts?${new URLSearchParams({ limit: "25", ...(after ? { after } : {}) })}`, signal);
      if (result.status === "error") return result;
      const parsed = z.object({ data: contactsPage }).safeParse(result.value);
      if (!parsed.success) return recordFailure("temporarily_unavailable");
      const { items, nextCursor } = parsed.data.data;
      if (items.some((row, i) => row.clientId !== clientId || row.id <= (i ? items[i - 1]!.id : after ?? "")) || (nextCursor !== null && nextCursor !== items.at(-1)?.id)) return recordFailure("temporarily_unavailable");
      return { status: "success" as const, page: parsed.data.data };
    },
  };
}
const unknown = (): Failure => ({ status: "error", code: "connection_error", message: "The result couldn’t be confirmed. Retry the same request before leaving or changing details. If you leave, review the latest records before submitting again." });
export function clientRecordAction(userId: string, workspaceId: string): ClientRecordAction {
  let attempt: { command: ClientRecordCommand; key: string; uncertain: boolean } | null = null;
  let busy = false;
  return async (input, abort) => {
    const parsed = commands.safeParse(input);
    if (!uuid.safeParse(workspaceId).success || !parsed.success) return recordFailure("invalid_request");
    const command = parsed.data;
    if (attempt && JSON.stringify(attempt.command) !== JSON.stringify(command)) return recordFailure("idempotency_conflict");
    if (busy) return unknown(); busy = true;
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(userId, signal)) return attempt?.uncertain ? { ...unknown(), recovery: "/login" } : { ...recordFailure("unauthenticated"), recovery: "/login" };
      attempt ??= { command, key: crypto.randomUUID(), uncertain: false };
      const wasUncertain = attempt.uncertain; attempt.uncertain = true;
      const contact = "contactId" in command ? command.contactId : null;
      const archive = command.operation.endsWith(".archive");
      const path = `/api/v1/workspaces/${workspaceId}/clients/${command.clientId}${command.operation.startsWith("contact.") ? `/contacts${contact ? `/${contact}` : ""}` : ""}${archive ? "/archive" : ""}`;
      const response = await fetch(path, { method: command.operation.endsWith(".update") ? "PATCH" : "POST", credentials: "same-origin", cache: "no-store", signal, headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.key, "X-RenewRelay-Identity": userId }, body: JSON.stringify(command.input) });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(userId, signal)) return { ...unknown(), recovery: "/login" };
      if (response.ok) {
        const result = command.operation.startsWith("client.") ? z.object({ data: clientView }).safeParse(value) : z.object({ data: contactView }).safeParse(value);
        if (!result.success) return unknown();
        const record = result.data.data;
        if (command.operation.startsWith("client.") ? record.id !== command.clientId : !("clientId" in record) || record.clientId !== command.clientId || (contact && record.id !== contact)) return unknown();
        if (archive ? !record.archivedAt : record.archivedAt !== null) return unknown();
        if ("name" in command.input && record.name !== command.input.name) return unknown();
        if ("email" in command.input && (!("email" in record) || record.email !== command.input.email)) return unknown();
        if ("expectedVersion" in command.input && record.version !== command.input.expectedVersion + 1) return unknown();
        attempt = null; return { status: "success", record };
      }
      if (response.status >= 500) return unknown();
      const rejected = await responseFailure(response, value);
      if (rejected.code === "idempotency_conflict") return rejected;
      if (wasUncertain) return { ...unknown(), recovery: rejected.recovery, retryAfterSeconds: rejected.retryAfterSeconds };
      attempt = null; return rejected;
    } catch { return unknown(); } finally { busy = false; }
  };
}
