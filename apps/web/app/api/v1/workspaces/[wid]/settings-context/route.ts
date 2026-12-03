import {observeRoute} from "@renewrelay/operations/telemetry";
import {uuid} from "@renewrelay/contracts/api";
import {withWorkspace,managers,requireRecentAuth} from "@renewrelay/domain/context";
import {workspaceEntitlement} from "@renewrelay/domain/billing/policy";
import {parse,read,type RouteParams} from "@server/http";
import {runtime} from "@server/runtime";
async function GETHandler(request:Request,{params}:RouteParams<"wid">){const {wid}=await params;return read(request,actor=>withWorkspace(runtime().db,actor,parse(uuid,wid),managers,false,async({tx,role,workspaceId})=>{const workspace=await tx.workspace.findUniqueOrThrow({where:{id:workspaceId},select:{id:true,name:true,timezone:true,version:true}}),billing=await workspaceEntitlement(tx,workspaceId);let recentAuth=true;try{requireRecentAuth(actor);}catch{recentAuth=false;}return {workspace:{...workspace,role},access:{actorId:actor.id,role,writable:billing.writable,deleting:billing.mode==="deleting",recentAuth,billingAvailable:role==="owner"&&process.env.RAZORPAY_BILLING_ENABLED==="true"&&!!process.env.RAZORPAY_KEY_ID&&!!process.env.RAZORPAY_KEY_SECRET&&!!process.env.RAZORPAY_PLAN_ID}};},"billing"));}
export const GET=observeRoute("/api/v1/workspaces/{wid}/settings-context",GETHandler);
