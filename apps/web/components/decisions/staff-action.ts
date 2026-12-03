import { z } from "zod";
import { uuid, version } from "../../../../packages/contracts/api";
import { issueDecision, resolveDecisionQuestion } from "../../../../packages/contracts/decisions";
import { dateOnly } from "../../../../packages/contracts/renewals";
import type { IssueAction } from "../../../../packages/ui/decisions/contracts";
import type { FollowThroughAction } from "../../../../packages/ui/renewals/follow-through-contracts";
import { confirmSession } from "../auth/login-action";
import { renewalMutation, renewalFailure } from "../renewals/renewal-action";
const iso = z.iso.datetime({ offset: true });
export const responseView = z.object({ id: uuid, choice: z.enum(["approve", "cancel", "question"]), question: z.string().max(1000).nullable(), createdAt: iso,
  request: z.object({ id: uuid, revision: version, recipientEmail: z.email(), service: z.string().min(1).max(120), currency: z.string().regex(/^[A-Z]{3}$/), amountMinor: z.number().int().min(0).max(2147483647), term: z.string().min(1).max(160), respondBy: dateOnly, customerNote: z.string().max(1000).nullable() }),
  resolution: z.object({ note: z.string().min(1).max(1000), createdAt: iso }).nullable(),
}).refine(value => value.choice === "question" ? !!value.question : value.question === null);
const responsePage = z.object({ items: z.array(responseView).max(25), nextCursor: uuid.nullable() });
export type ResponsePage = z.infer<typeof responsePage>;
export function decisionStaffActions(identity: string, workspaceId: string, cycleId: string, responseId?: string) {
  const root = `/cycles/${cycleId}`, valid = uuid.safeParse(cycleId).success && uuid.safeParse(workspaceId).success;
  const issue = renewalMutation(identity, workspaceId, root + "/requests", "POST", issueDecision, (value, input) => {
    const result = z.object({ data: z.object({ requestId: uuid, revision: version, version, queued: z.literal(true) }) }).safeParse(value);
    return result.success && result.data.data.version === input.expectedVersion + 1 ? result.data.data : null;
  });
  const resolve = renewalMutation(identity, workspaceId, root + `/responses/${responseId}/resolve`, "POST", resolveDecisionQuestion, (value, input) => {
    const result = z.object({ data: z.object({ responseId: uuid, resolved: z.literal(true), version }) }).safeParse(value);
    return result.success && result.data.data.responseId === responseId && result.data.data.version === input.expectedVersion + 1 ? { version: result.data.data.version } : null;
  });
  const issueAction: IssueAction = async (input, signal) => { if (!valid) return renewalFailure("invalid_request"); const result = await issue(input, signal); return result.status === "success" ? { status: "success", ...result.value } : result; };
  const resolveAction: FollowThroughAction = async (command, signal) => { if (!valid || !uuid.safeParse(responseId).success || command.operation !== "resolve-question" || command.responseId !== responseId) return renewalFailure("invalid_request"); const result = await resolve(command.input, signal); return result.status === "success" ? { status: "success", ...result.value } : result; };
  async function responses(after: string | undefined, abort: AbortSignal, single?: string): Promise<{status:"success";data:ResponsePage}|ReturnType<typeof renewalFailure>> {
    if (!valid || after && !uuid.safeParse(after).success || single && !uuid.safeParse(single).success) return renewalFailure("invalid_request");
    const signal = AbortSignal.any([abort, AbortSignal.timeout(20_000)]);
    try {
      if (!await confirmSession(identity, signal)) return renewalFailure("unauthenticated");
      const response = await fetch(`/api/v1/workspaces/${workspaceId}${root}/responses${single ? `/${single}` : `?${new URLSearchParams({limit:"25",...(after?{after}:{})})}`}`, { signal, credentials:"same-origin",cache:"no-store",headers:{"X-RenewRelay-Identity":identity} });
      const value:unknown = await response.json().catch(()=>null);
      if (!await confirmSession(identity, signal)) return renewalFailure("unauthenticated");
      if (!response.ok) { const parsed=z.object({error:z.object({code:z.string()})}).safeParse(value); if(response.status===429){const seconds=Number(response.headers.get("Retry-After")??60);return {status:"error",code:"rate_limited",message:"Too many requests. Wait before retrying.",retryAfterSeconds:Number.isFinite(seconds)?Math.max(1,Math.min(3600,Math.ceil(seconds))):60};}return renewalFailure(response.status===401?"unauthenticated":parsed.success?parsed.data.error.code:"temporarily_unavailable"); }
      const envelope=z.object({data:z.unknown()}).safeParse(value); const parsed = z.object({data:responsePage}).safeParse(single && envelope.success ? {data:{items:[envelope.data.data],nextCursor:null}} : value); if(!parsed.success)return renewalFailure("temporarily_unavailable");
      const page=parsed.data.data;if(single && page.items[0]?.id !== single)return renewalFailure("temporarily_unavailable");if(new Set(page.items.map(row=>row.id)).size!==page.items.length||after&&page.items.some(row=>row.id===after)||page.nextCursor!==null&&page.nextCursor!==page.items.at(-1)?.id)return renewalFailure("temporarily_unavailable");
      return {status:"success",data:page};
    } catch {return renewalFailure("session_unconfirmed");}
  }
  return {issue:issueAction,resolve:resolveAction,responses,response:(id:string,signal:AbortSignal)=>responses(undefined,signal,id)};
}
