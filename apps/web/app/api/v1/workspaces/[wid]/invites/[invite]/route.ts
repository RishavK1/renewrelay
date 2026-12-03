import { observeRoute } from "@renewrelay/operations/telemetry";
import { uuid } from "@renewrelay/contracts/api";
import {managers,withWorkspace} from "@renewrelay/domain/context";
import {DomainError} from "@renewrelay/domain/errors";
import { revokeInvitation } from "@renewrelay/domain/workspaces";
import { parse, read, writeWithoutBody, type RouteParams } from "@server/http";
import { runtime } from "@server/runtime";


async function DELETEHandler(request: Request, { params }: RouteParams<"wid" | "invite">) {
  const { wid, invite } = await params;
  return writeWithoutBody(request, "invitation.revoke", (cmd) =>
    revokeInvitation(runtime().db, cmd, parse(uuid, wid), parse(uuid, invite)));
}

export const DELETE = observeRoute("/api/v1/workspaces/{wid}/invites/{invite}", DELETEHandler);

async function GETHandler(request:Request,{params}:RouteParams<"wid"|"invite">){const {wid,invite}=await params;return read(request,actor=>withWorkspace(runtime().db,actor,parse(uuid,wid),managers,false,async({tx,workspaceId})=>{const result=await tx.invitation.findFirst({where:{workspaceId,id:parse(uuid,invite)},select:{id:true,email:true,role:true,expiresAt:true,acceptedAt:true,revokedAt:true}});if(!result)throw new DomainError(404,"not_found","Invitation unavailable.");return result;}));}
export const GET=observeRoute("/api/v1/workspaces/{wid}/invites/{invite}",GETHandler);
