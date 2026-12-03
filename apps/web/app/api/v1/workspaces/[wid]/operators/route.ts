import { observeRoute } from "@renewrelay/operations/telemetry";
import { operatorPage, uuid } from "@renewrelay/contracts/api";
import { listOperators } from "@renewrelay/domain/workspaces";
import { parse, query, read, type RouteParams } from "@server/http";
import { runtime } from "@server/runtime";
async function GETHandler(request: Request, { params }: RouteParams<"wid">) {
  const { wid } = await params;
  return read(request, actor => listOperators(runtime().db, actor, parse(uuid, wid), query(request, operatorPage)));
}
export const GET = observeRoute("/api/v1/workspaces/{wid}/operators", GETHandler);
