import { observeRoute } from "@renewrelay/operations/telemetry";
import { uuid } from "@renewrelay/contracts/api";
import { getDecisionResponse } from "@renewrelay/domain/decisions/history";
import { parse, read, type RouteParams } from "@server/http";
import { runtime } from "@server/runtime";
async function GETHandler(request: Request, {params}: RouteParams<"wid" | "cycle" | "response">) {
  const {wid, cycle, response} = await params;
  return read(request, actor => getDecisionResponse(runtime().db, actor, parse(uuid,wid), parse(uuid,cycle), parse(uuid,response)));
}
export const GET = observeRoute("/api/v1/workspaces/{wid}/cycles/{cycle}/responses/{response}", GETHandler);
