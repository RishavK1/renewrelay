import { z } from "zod";
import { uuid } from "../../../../packages/contracts/api";
import { offlineDecision, readyCycle, setBlocker, completeCycle, setBilling, editRenewal, correctCycle, withdrawCycle, archiveItem } from "../../../../packages/contracts/renewals";
import type { RenewalEditAction } from "../../../../packages/ui/renewals/edit-contracts";
import type { FollowThroughAction } from "../../../../packages/ui/renewals/follow-through-contracts";
import type { OrganizationAction } from "../../../../packages/ui/renewals/organization-contracts";
import { cycleView, itemView, renewalFailure, renewalMutation } from "./renewal-action";
export type ReadinessCommand = { operation: "ready"; input: z.infer<typeof readyCycle> } | { operation: "blocker"; input: z.infer<typeof setBlocker> };
export type ReadinessAction = (command: ReadinessCommand, signal: AbortSignal) => Promise<{ status: "success"; version: number } | ReturnType<typeof renewalFailure>>;
export function workflowActions(identity: string, workspaceId: string, cycleId: string, itemId: string) {
  const valid = uuid.safeParse(cycleId).success && uuid.safeParse(itemId).success;
  const root = `/cycles/${cycleId}`;
  function cycleCommand<I extends { expectedVersion: number }>(path: string, method: "POST" | "PATCH", schema: z.ZodType<I>, matches: (cycle: z.infer<typeof cycleView>, input: I) => boolean) {
    return renewalMutation(identity, workspaceId, root + path, method, schema, (value, input) => {
      const result = z.object({ data: cycleView }).safeParse(value);
      if (!result.success) return null;
      const cycle = result.data.data;
      return cycle.id === cycleId && cycle.itemId === itemId && cycle.workspaceId === workspaceId && cycle.version === input.expectedVersion + 1 && matches(cycle, input) ? { version: cycle.version } : null;
    });
  }
  const offline = cycleCommand("/record-offline", "POST", offlineDecision, (c, i) => c.state === "ready" && !c.closedAt && c.intendedAction === i.action);
  const ready = cycleCommand("/ready", "POST", readyCycle, (c, i) => c.state === "ready" && !c.closedAt && c.intendedAction === i.action);
  const blocker = cycleCommand("/blocker", "PATCH", setBlocker, (c, i) => !c.closedAt && c.state !== "draft" && c.blockedReason === (i.blocked ? i.reason : null));
  const billing = cycleCommand("/billing", "PATCH", setBilling, (c, i) => !!c.closedAt && c.payer === "agency" && c.rebillable && ["renewed", "cancelled"].includes(c.state) && c.billingStatus === i.status && c.invoiceReference === (i.invoiceReference ?? null));
  const correct = cycleCommand("/correct", "POST", correctCycle, c=>!!c.closedAt);
  const withdraw = cycleCommand("/withdraw", "POST", withdrawCycle, (c, i) => c.state === "withdrawn" && !!c.closedAt && c.blockedReason === null && c.outcomeNote === i.reason);
  const complete = renewalMutation(identity, workspaceId, root + "/complete", "POST", completeCycle, (value, input) => {
    const result = z.object({ data: z.object({ cycle: cycleView, successor: cycleView.nullable() }) }).safeParse(value);
    if (!result.success) return null;
    const { cycle: c, successor: next } = result.data.data;
    if (c.id !== cycleId || c.itemId !== itemId || c.workspaceId !== workspaceId || c.version !== input.expectedVersion + 1 || c.state !== input.outcome || !c.closedAt || c.performedOn !== input.performedOn || c.providerReference !== (input.providerReference ?? null) || c.outcomeNote !== (input.note ?? null) || c.billingStatus !== (c.payer === "agency" && c.rebillable ? "to_invoice" : "not_applicable")) return null;
    if (input.next ? !next || next.id === c.id || next.workspaceId !== workspaceId || next.itemId !== itemId || next.sequence !== c.sequence + 1 || next.version !== 1 || next.state !== "open" || next.closedAt !== null || next.intendedAction !== null || next.expiryOn !== input.next.expiryOn || next.noticeBy !== input.next.noticeBy || next.respondBy !== input.next.respondBy : next !== null) return null;
    if (next) for (const key of ["timezone", "operatorId", "service", "provider", "payer", "rebillable", "autoRenew", "currency", "supplierCostMinor", "clientQuoteMinor", "term"] as const) if (next[key] !== c[key]) return null;
    return { version: c.version, successorId: next?.id ?? null };
  });
  const assignment = renewalMutation(identity, workspaceId, `/items/${itemId}`, "PATCH", editRenewal, (value, input) => {
    const result = z.object({ data: itemView }).safeParse(value); if (!result.success) return null;
    const item = result.data.data;
    return item.id === itemId && item.workspaceId === workspaceId && item.version === input.expectedVersion + 1 && !item.archivedAt && (!input.operatorId || item.operatorId === input.operatorId) && (!input.recurrence || item.recurrence === input.recurrence) ? true : null;
  });
  const archive = renewalMutation(identity, workspaceId, `/items/${itemId}/archive`, "POST", archiveItem, (value, input) => {
    const result = z.object({ data: itemView }).safeParse(value); if (!result.success) return null;
    const item = result.data.data;
    return item.id === itemId && item.workspaceId === workspaceId && item.version === input.expectedVersion + 1 && !!item.archivedAt ? true : null;
  });
  const editAction: RenewalEditAction = async (command, signal) => {
    if (!valid || command.operation !== "record-offline") return renewalFailure("invalid_request");
    const result = await offline(command.input, signal); return result.status === "success" ? { status: "success", ...result.value } : result;
  };
  const readiness: ReadinessAction = async (command, signal) => {
    if (!valid) return renewalFailure("invalid_request");
    const result = command.operation === "ready" ? await ready(command.input, signal) : command.operation === "blocker" ? await blocker(command.input, signal) : null;
    return result ? result.status === "success" ? { status: "success", ...result.value } : result : renewalFailure("invalid_request");
  };
  const follow: FollowThroughAction = async (command, signal) => {
    if (!valid) return renewalFailure("invalid_request");
    const result = command.operation === "complete" ? await complete(command.input, signal) : command.operation === "billing" ? await billing(command.input, signal) : command.operation === "clear-blocker" && command.input.blocked === false ? await blocker(command.input, signal) : null;
    return result ? result.status === "success" ? { status: "success", ...result.value } : result : renewalFailure("invalid_request");
  };
  const organization: OrganizationAction = async (command, signal) => {
    if (!valid) return renewalFailure("invalid_request");
    const result = command.operation === "assignment" ? await assignment(command.input, signal) : command.operation === "archive" ? await archive(command.input, signal) : command.operation === "correct" ? await correct(command.input, signal) : command.operation === "withdraw" ? await withdraw(command.input, signal) : null;
    return result ? result.status === "success" ? { status: "success" } : result : renewalFailure("invalid_request");
  };
  return { edit: editAction, readiness, follow, organization };
}
