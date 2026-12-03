import {observeRoute} from "@renewrelay/operations/telemetry";
import {uuid} from "@renewrelay/contracts/api";
import {decisionRequestSummary} from "@renewrelay/domain/decisions/tracking";
import {parse,read,type RouteParams} from "@server/http";
import {runtime} from "@server/runtime";
async function GETHandler(request:Request,{params}:RouteParams<"wid"|"cycle"|"request">){const ids=await params;return read(request,actor=>decisionRequestSummary(runtime().db,actor,parse(uuid,ids.wid),parse(uuid,ids.cycle),parse(uuid,ids.request)));}
export const GET=observeRoute("/api/v1/workspaces/{wid}/cycles/{cycle}/requests/{request}",GETHandler);
