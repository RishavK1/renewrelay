import { z } from "zod";
import { observeRoute } from "@renewrelay/operations/telemetry";
import { preview } from "@renewrelay/domain/decisions/service";
import { publicCommand } from "@server/http";
import { decisionSession } from "@server/decision-session";
import { runtime } from "@server/runtime";
async function POSTHandler(request: Request) {
  return publicCommand(request, z.strictObject({}), async () => {
    const session = await decisionSession(request, true);
    return preview(runtime().db, session.token, true);
  });
}
export const POST = observeRoute("/api/v1/decisions/session/preview", POSTHandler);
