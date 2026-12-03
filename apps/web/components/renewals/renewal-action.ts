import { z } from "zod";
import { uuid, userId, timezone, operatorPage } from "../../../../packages/contracts/api";
import { activateDraft, createRenewal, editCycle, cycleFilter, dateOnly, recurrence, renewalState, schedule } from "../../../../packages/contracts/renewals";
import type { RenewalCreateAction } from "../../../../packages/ui/renewals/contracts";
import type { RenewalEditAction } from "../../../../packages/ui/renewals/edit-contracts";
import type { DecisionFailure } from "../../../../packages/ui/decisions/contracts";
import { confirmSession } from "../auth/login-action";
const iso = z.iso.datetime({ offset: true }), outputVersion = z.number().int().min(1).max(2_147_483_647);
export const itemView = z.object({ workspaceId: uuid, id: uuid, clientId: uuid, operatorId: userId, service: createRenewal.shape.service, provider: createRenewal.shape.provider, recurrence, version: outputVersion, archivedAt: iso.nullable() });
export const cycleView = z.object({
  workspaceId: uuid, id: uuid, itemId: uuid, operatorId: userId, sequence: z.number().int().positive(), version: outputVersion, state: renewalState, timezone,
  service: createRenewal.shape.service, provider: createRenewal.shape.provider, payer: createRenewal.shape.payer, rebillable: z.boolean(), autoRenew: z.boolean(), currency: createRenewal.shape.currency,
  supplierCostMinor: createRenewal.shape.supplierCostMinor, clientQuoteMinor: createRenewal.shape.clientQuoteMinor, term: createRenewal.shape.term,
  expiryOn: dateOnly, noticeBy: dateOnly.nullable(), respondBy: dateOnly.nullable(), nextActionOn: dateOnly,
  overdue: z.boolean(), providerNoticeMissed: z.boolean(), intendedAction: z.enum(["renew", "cancel"]).nullable(), blockedReason: z.string().max(1000).nullable(),
  billingStatus: z.enum(["not_applicable", "to_invoice", "invoiced"]), closedAt: iso.nullable(), performedOn: dateOnly.nullable(), providerReference: z.string().max(160).nullable(), outcomeNote: z.string().max(1000).nullable(), invoiceReference: z.string().max(160).nullable(),
});
const queueRow = cycleView.omit({ workspaceId: true, supplierCostMinor: true, term: true, payer: true, rebillable: true, performedOn: true, providerReference: true, outcomeNote: true, invoiceReference: true }).extend({ clientId: uuid, clientName: z.string().min(1).max(120), operatorLabel: z.string().max(254).nullable() });
const queuePage = z.object({ items: z.array(queueRow).max(25), nextCursor: z.string().regex(/^[A-Za-z0-9_-]+$/).max(256).nullable() });
export const detailView = z.object({ item: itemView, cycle: cycleView, clientName: z.string().min(1).max(120), operatorLabel: z.string().max(254).nullable(), allowedActions: z.array(z.enum(["correct", "billing", "activate", "revise", "withdraw", "blocker", "complete", "ready", "record_offline", "issue"])), suggestedNext: schedule.nullable(), hasOutstandingRequests:z.boolean().optional() });
const operatorView = z.object({ userId, label: z.string().min(1).max(254) });
const operatorsPage = z.object({ items: z.array(operatorView).max(25), nextCursor: userId.nullable() });
export type RenewalPage = z.infer<typeof queuePage>;
export type RenewalDetail = z.infer<typeof detailView>;
export type OperatorPage = z.infer<typeof operatorsPage>;
const messages: Record<string, string> = {
  unresolved_questions: "Resolve the client’s questions in Client responses before issuing a new request.", question_resolved: "This question already has a resolution. Reload the current responses.", recipient_suppressed: "Delivery to this address is blocked. Review the client contact before trying again.", decision_unavailable: "This request is no longer actionable. Review the current renewal and client contact.",
  unauthenticated: "Your account session ended or changed. Log in again.", email_unverified: "Verify your email address to continue.", mfa_required: "Verify your authenticator before using this workspace.", forbidden: "Your account cannot perform this action.", not_found: "This renewal or workspace record is no longer available.", workspace_deleting: "This workspace is scheduled for deletion.", workspace_read_only: "This workspace currently permits reading only. Changes are unavailable.", item_limit: "This workspace has reached its renewal limit. Review its existing records before adding another.", invalid_operator: "This assignee is no longer active. Reload the available team members.", invalid_transition: "This change is no longer allowed. Review the current renewal and provider agreement requirements.", stale_version: "This renewal changed. Return to its details and review the current version before trying again.", invalid_request: "Check the fields and dates before trying again.", invalid_cursor: "This page cursor is no longer valid. Refresh the renewal list.", idempotency_conflict: "This request conflicts with an earlier attempt. Review the latest records before starting again.", temporarily_unavailable: "Renewal information couldn’t be loaded. Try again shortly.", session_unconfirmed: "Your session couldn’t be confirmed. Check your connection and retry.", request_rejected: "This request was rejected. Reload the current record and review its details before retrying.",
};
export const renewalFailure = (code: string): DecisionFailure => ({ status: "error", code, message: messages[code] ?? messages.temporarily_unavailable! });
async function rejection(response: Response, value: unknown): Promise<DecisionFailure> {
  if (response.status === 429) { const seconds = Number(response.headers.get("Retry-After") ?? 60); return { status: "error", code: "rate_limited", message: "Too many requests. Wait before retrying.", retryAfterSeconds: Number.isFinite(seconds) ? Math.min(3600, Math.max(1, Math.ceil(seconds))) : 60 }; }
  const parsed = z.object({ error: z.object({ code: z.string() }) }).safeParse(value);
  return renewalFailure(response.status === 401 ? "unauthenticated" : parsed.success && Object.hasOwn(messages, parsed.data.error.code) ? parsed.data.error.code : response.status >= 500 ? "temporarily_unavailable" : "request_rejected");
}
export function renewalReads(identity: string, workspaceId: string) {
  const base = `/api/v1/workspaces/${workspaceId}`;
  async function get<S extends z.ZodType>(path: string, schema: S, abort: AbortSignal): Promise<{ status: "success"; data: z.output<S> } | DecisionFailure> {
    if (!uuid.safeParse(workspaceId).success) return renewalFailure("not_found");
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(identity, signal)) return renewalFailure("unauthenticated");
      const response = await fetch(base + path, { signal, credentials: "same-origin", cache: "no-store", headers: { "X-RenewRelay-Identity": identity } });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(identity, signal)) return renewalFailure("unauthenticated");
      if (!response.ok) return rejection(response, value);
      const envelope = z.object({ data: z.unknown() }).safeParse(value);
      const parsed = schema.safeParse(envelope.success ? envelope.data.data : null);
      return parsed.success ? { status: "success", data: parsed.data } : renewalFailure("temporarily_unavailable");
    } catch { return renewalFailure("session_unconfirmed"); }
  }
  return {
    async list(input: z.output<typeof cycleFilter>, abort: AbortSignal) {
      const parsed = cycleFilter.safeParse({ ...input, limit: "25" }); if (!parsed.success) return renewalFailure("invalid_request");
      const query = new URLSearchParams(); for (const [key, value] of Object.entries(parsed.data)) query.set(key, String(value));
      const result = await get(`/cycles?${query}`, queuePage, abort);
      if (result.status === "success" && (new Set(result.data.items.map(row => row.id)).size !== result.data.items.length || result.data.nextCursor && !result.data.items.length)) return renewalFailure("temporarily_unavailable");
      return result;
    },
    async detail(id: string, abort: AbortSignal) {
      if (!uuid.safeParse(id).success) return renewalFailure("not_found");
      const result = await get(`/cycles/${id}`, detailView, abort);
      if (result.status === "success" && (result.data.cycle.id !== id || result.data.cycle.itemId !== result.data.item.id || result.data.item.workspaceId !== workspaceId || result.data.cycle.workspaceId !== workspaceId)) return renewalFailure("temporarily_unavailable");
      return result;
    },
    async history(id: string, after: string | undefined, abort: AbortSignal) {
      if (!uuid.safeParse(id).success || after && !uuid.safeParse(after).success) return renewalFailure("invalid_request");
      const schema = z.object({ items: z.array(z.object({ id: uuid, event: z.string().max(120), actorId: userId.nullable(), details: z.unknown(), createdAt: iso })).max(25), nextCursor: uuid.nullable() });
      const result = await get(`/cycles/${id}/history?${new URLSearchParams({ limit: "25", ...(after ? { after } : {}) })}`, schema, abort);
      if (result.status === "success" && (new Set(result.data.items.map(row => row.id)).size !== result.data.items.length || after && result.data.items.some(row => row.id === after) || result.data.nextCursor !== null && result.data.nextCursor !== result.data.items.at(-1)?.id)) return renewalFailure("temporarily_unavailable");
      return result;
    },
    async operators(after: string | undefined, abort: AbortSignal) {
      if (!operatorPage.safeParse({ limit: "25", ...(after ? { after } : {}) }).success) return renewalFailure("invalid_request");
      const result = await get(`/operators?${new URLSearchParams({ limit: "25", ...(after ? { after } : {}) })}`, operatorsPage, abort);
      if (result.status === "success" && ((new Set(result.data.items.map(row => row.userId)).size !== result.data.items.length || !!after && result.data.items.some(row => row.userId === after)) || result.data.nextCursor !== null && result.data.nextCursor !== result.data.items.at(-1)?.userId)) return renewalFailure("temporarily_unavailable");
      return result;
    },
  };
}
const unknown = (): DecisionFailure => ({ status: "error", code: "connection_error", message: "The result couldn’t be confirmed. Retry the original request before changing its details. If you leave or reload, review the saved records before submitting again." });
/** One factory per bound operation; preserve its original key/body through uncertainty. */
export function renewalMutation<I, O>(identity: string, workspaceId: string, path: string, method: "POST" | "PATCH", schema: z.ZodType<I>, validate: (value: unknown, input: I) => O | null) {
  let attempt: { input: I; body: string; key: string; uncertain: boolean } | null = null, busy = false;
  return async (raw: I, abort: AbortSignal): Promise<{ status: "success"; value: O } | DecisionFailure> => {
    const parsed = schema.safeParse(raw); if (!uuid.safeParse(workspaceId).success || !parsed.success) return renewalFailure("invalid_request");
    const body = JSON.stringify(parsed.data); if (attempt && body !== attempt.body) return renewalFailure("idempotency_conflict");
    if (busy) return unknown(); busy = true; const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(identity, signal)) return attempt?.uncertain ? unknown() : renewalFailure("unauthenticated");
      attempt ??= { input: parsed.data, body, key: crypto.randomUUID(), uncertain: false };
      const wasUncertain = attempt.uncertain; attempt.uncertain = true;
      const response = await fetch(`/api/v1/workspaces/${workspaceId}${path}`, { method, signal, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-RenewRelay-Identity": identity, "Idempotency-Key": attempt.key }, body: attempt.body });
      const value: unknown = await response.json().catch(() => null);
      if (!await confirmSession(identity, signal)) return unknown();
      if (response.ok) { const confirmed = validate(value, attempt.input); if (!confirmed) return unknown(); attempt = null; return { status: "success", value: confirmed }; }
      if (response.status >= 500) return unknown();
      const error = await rejection(response, value);
      if (error.code === "idempotency_conflict") return error;
      if (wasUncertain) return { ...unknown(), retryAfterSeconds: error.retryAfterSeconds };
      attempt = null; return error;
    } catch { return unknown(); } finally { busy = false; }
  };
}
export function renewalCreateAction(identity: string, workspaceId: string): RenewalCreateAction {
  const action = renewalMutation(identity, workspaceId, "/items", "POST", createRenewal, (value, input) => {
    const parsed = z.object({ data: z.object({ item: itemView, cycle: cycleView }) }).safeParse(value); if (!parsed.success) return null;
    const { item, cycle } = parsed.data.data;
    if (item.workspaceId !== workspaceId || cycle.workspaceId !== workspaceId || item.clientId !== input.clientId || item.id !== cycle.itemId || item.operatorId !== input.operatorId || cycle.operatorId !== input.operatorId || item.recurrence !== input.recurrence || item.archivedAt || item.version !== 1 || cycle.version !== 1 || cycle.state !== (input.mode === "draft" ? "draft" : "open")) return null;
    for (const key of ["service", "provider", "expiryOn", "noticeBy", "respondBy", "payer", "rebillable", "autoRenew", "currency", "supplierCostMinor", "clientQuoteMinor", "term"] as const) if (cycle[key] !== input[key]) return null;
    return { item, cycle: { id: cycle.id, itemId: cycle.itemId, state: cycle.state === "draft" ? "draft" as const : "open" as const, version: cycle.version } };
  });
  return async (input, signal) => { const result = await action(input, signal); return result.status === "success" ? { status: "success", ...result.value } : result; };
}
export function renewalReviseAction(identity: string, workspaceId: string, cycleId: string): RenewalEditAction {
  const action = renewalMutation(identity, workspaceId, `/cycles/${cycleId}`, "PATCH", editCycle, (value, input) => {
    const parsed = z.object({ data: cycleView }).safeParse(value); if (!parsed.success) return null;
    const cycle = parsed.data.data;
    if (cycle.id !== cycleId || cycle.workspaceId !== workspaceId || cycle.version !== input.expectedVersion + 1 || !["open", "draft"].includes(cycle.state) || cycle.intendedAction !== null || cycle.closedAt !== null) return null;
    for (const key of ["service", "provider", "expiryOn", "noticeBy", "respondBy", "payer", "rebillable", "autoRenew", "currency", "supplierCostMinor", "clientQuoteMinor", "term"] as const) if (cycle[key] !== input[key]) return null;
    return { version: cycle.version };
  });
  return async (command, signal) => { if (command.operation !== "revise" || !uuid.safeParse(cycleId).success) return renewalFailure("invalid_request"); const result = await action(command.input, signal); return result.status === "success" ? { status: "success", ...result.value } : result; };
}

export function renewalActivateAction(identity: string, workspaceId: string, cycleId: string): RenewalEditAction {
  const action = renewalMutation(identity, workspaceId, `/cycles/${cycleId}/activate`, "POST", activateDraft, (value, input) => {
    const parsed = z.object({ data: cycleView }).safeParse(value);
    if (!parsed.success) return null;
    const cycle = parsed.data.data;
    if (cycle.id !== cycleId || cycle.workspaceId !== workspaceId || cycle.version !== input.expectedVersion + 1 || cycle.state !== "open" || cycle.closedAt !== null || cycle.intendedAction !== null) return null;
    return { version: cycle.version };
  });
  return async (command, signal) => {
    if (command.operation !== "activate" || !uuid.safeParse(cycleId).success) return renewalFailure("invalid_request");
    const result = await action(command.input, signal);
    if (result.status === "success") return { status: "success", ...result.value };
    return result.code === "invalid_transition" ? { ...result, message: "Only a current draft can be activated. Return to the renewal and review its latest details." } : result;
  };
}
