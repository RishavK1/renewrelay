import type {PrismaClient} from "../../db/generated/client";
import {allStaff,withWorkspace,type Actor} from "../context";
import {workspaceEntitlement} from "../billing/policy";
import {DomainError} from "../errors";
import {pageResult,type Page} from "../pagination";
import {dateText} from "../renewal-dates";
import {findCycle} from "../renewals/records";
export function decisionDeliveries(db:PrismaClient,actor:Actor,workspaceId:string,page:Page){
 return withWorkspace(db,actor,workspaceId,allStaff,false,async({tx})=>{
  const limit=page.limit??25;
  const rows=await tx.decisionDelivery.findMany({where:{workspaceId,id:page.after?{gt:page.after}:undefined},orderBy:{id:"asc"},take:limit+1,
   select:{id:true,requestId:true,kind:true,status:true,attempts:true,runAt:true,lastError:true,request:{select:{revision:true,cycle:{select:{id:true,service:true,item:{select:{client:{select:{name:true}}}}}}}}}});
  return pageResult(rows.map(({request,...delivery})=>({...delivery,cycleId:request.cycle.id,service:request.cycle.service,clientName:request.cycle.item.client.name,revision:request.revision})),limit);
 });
}
export function decisionRequestSummary(db:PrismaClient,actor:Actor,workspaceId:string,cycleId:string,requestId:string){
 return withWorkspace(db,actor,workspaceId,allStaff,false,async({tx})=>{
  const {cycle}=await findCycle(tx,workspaceId,cycleId);
  const request=await tx.decisionRequest.findFirst({where:{workspaceId,cycleId,id:requestId},include:{contact:true}});
  if(!request)throw new DomainError(404,"not_found","This request is no longer available.");
  const access=await workspaceEntitlement(tx,workspaceId);
  const suppressed=!!await tx.suppressedRecipient.findUnique({where:{email:request.recipientEmail},select:{email:true}});
  const unavailableReason=!access.writable?"workspace_read_only":request.supersededAt?"request_replaced":request.decidedAt?"decision_recorded":cycle.closedAt||cycle.state!=="open"?"cycle_unavailable":request.deadlineAt<=new Date()?"deadline_passed":request.contact.archivedAt||request.recipientEmail!==request.contact.email?"contact_changed":suppressed?"recipient_suppressed":null;
  return {requestId:request.id,cycleId,revision:request.revision,recipientEmail:request.recipientEmail,service:request.service,currency:request.currency,amountMinor:request.amountMinor,term:request.term,respondBy:dateText(request.respondBy),timezone:cycle.timezone,customerNote:request.customerNote,createdAt:request.createdAt,deadlineAt:request.deadlineAt,cycleVersion:cycle.version,canResend:unavailableReason===null,unavailableReason};
 });
}
