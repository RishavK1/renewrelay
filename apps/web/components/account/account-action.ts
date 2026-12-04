import {z} from "zod";
import {page,uuid} from "../../../../packages/contracts/api";
import {deleteAccountInput,revokeSessionsInput,sessionPageInput,type AccountReadAction,type AccountDeleteAction,type RevokeAction} from "../../../../packages/ui/account/contracts";
import type {SignoutAction} from "../../../../packages/ui/account/signout-screen";
import {staffRead,staffMutation,staffFailure,safeRejection} from "../shared/staff-transport";
import {confirmSession,signOut} from "../auth/login-action";
const instant=z.iso.datetime(),id=z.string().min(1).max(128);
export const profileView=z.object({id,name:z.string(),email:z.email(),emailVerified:z.boolean(),image:z.string().nullable(),createdAt:instant,updatedAt:instant});
export const accountContextView=z.object({profile:profileView,access:z.object({recentAuth:z.boolean(),passwordRequired:z.boolean().optional()}),currentSessionId:id});
export type AccountContext=z.infer<typeof accountContextView>;
const sessionView=z.object({id,createdAt:instant,expiresAt:instant,ipAddress:z.string().nullable(),userAgent:z.string().nullable()});
const eventView=z.object({id:uuid,event:z.string(),details:z.unknown(),createdAt:instant});
const paged=<S extends z.ZodType>(schema:S,cursor:z.ZodType<string>=uuid)=>z.object({items:z.array(schema).max(100),nextCursor:cursor.nullable()});
const exportView=z.object({profile:profileView,accounts:z.array(z.object({providerId:z.string(),accountId:z.string(),createdAt:instant,updatedAt:instant})).max(100),memberships:paged(z.object({id:uuid,workspaceId:uuid,role:z.enum(['owner','admin','member']),joinedAt:instant,removedAt:instant.nullable()})),sessions:z.literal('/api/v1/account/sessions'),securityEvents:z.literal('/api/v1/account/security-events'),workspaceData:z.string()});
const eligibilityView=z.object({eligible:z.boolean(),retainedMemberships:z.number().int().nonnegative(),requirement:z.string(),scope:z.string()}).refine(v=>v.eligible===(v.retainedMemberships===0));
export function accountReads(identity:string){
 const context=async(signal:AbortSignal)=>{const result=await staffRead(identity,'/api/v1/account/context',accountContextView,signal);return result.status==='success'&&result.data.profile.id!==identity?staffFailure('unauthenticated'):result;};
 const read:AccountReadAction=async(command,signal)=>{
  const input=command.operation==='eligibility'?null:(command.operation==='sessions'?sessionPageInput:page).safeParse({...command.query,limit:String(command.query.limit)});
  if(input&&!input.success)return staffFailure('invalid_request');
  const query=input?.success?'?'+new URLSearchParams(Object.entries(input.data).map(([k,v])=>[k,String(v)])):'';
  if(command.operation==='sessions'){const result=await staffRead(identity,'/api/v1/account/sessions'+query,paged(sessionView,id),signal);return result.status==='success'?{status:'success',operation:'sessions',page:result.data}:result;}
  if(command.operation==='events'){const result=await staffRead(identity,'/api/v1/account/security-events'+query,paged(eventView),signal);return result.status==='success'?{status:'success',operation:'events',page:result.data}:result;}
  if(command.operation==='export'){const result=await staffRead(identity,'/api/v1/account/export'+query,exportView,signal);if(result.status==='error')return result;return result.data.profile.id===identity&&result.data.memberships.items.every(row=>row.id===row.workspaceId)?{status:'success',operation:'export',data:result.data}:staffFailure('temporarily_unavailable');}
  const result=await staffRead(identity,'/api/v1/account/deletion-preview',eligibilityView,signal);return result.status==='success'?{status:'success',operation:'eligibility',data:result.data}:result;
 };return {context,read};
}
const terminalUnknown=()=>({status:"error" as const,code:"connection_error",message:"The result couldn’t be confirmed. This action will not be retried automatically. Check account access before continuing; a missing session is not confirmation."});
export function accountActions(identity:string,currentSessionId:string){
 const revoked=z.object({data:z.object({revoked:z.number().int().nonnegative()})});
 const other=staffMutation(identity,'/api/v1/account/sessions/revoke','POST',revokeSessionsInput,value=>{const v=revoked.safeParse(value);return v.success?v.data.data:null;});
 let endedAttempt=false,deletionAttempt=false;
 // Terminal writes can remove the session. Only their explicit valid response is success;
 // neither a follow-up401 nor a missing session is a receipt. Never replay these writes.
 async function terminal(path:string,input:unknown,abort:AbortSignal,validate:(v:unknown)=>unknown){const signal=AbortSignal.any([abort,AbortSignal.timeout(20000)]);try{const context=await accountReads(identity).context(signal);if(context.status==='error')return context;if(context.data.currentSessionId!==currentSessionId)return staffFailure('reauthentication_required');const response=await fetch(path,{method:'POST',signal,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-RenewRelay-Identity':identity,'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(input)});const value:unknown=await response.json().catch(()=>null);if(!response.ok)return response.status>=500?terminalUnknown():safeRejection(response,value);return validate(value)?{status:'success' as const,value}:terminalUnknown();}catch{return terminalUnknown();}}
 const revoke:RevokeAction=async(input,signal)=>{if(!revokeSessionsInput.safeParse(input).success)return staffFailure('invalid_request');if('sessionId' in input&&input.sessionId!==currentSessionId){const result=await other(input,signal);return result.status==='success'?{status:'success',revoked:result.data.revoked}:result;}if(endedAttempt)return terminalUnknown();endedAttempt=true;const result=await terminal('/api/v1/account/sessions/revoke',input,signal,value=>revoked.safeParse(value).success);if(result.status==='error'){if(result.code!=='connection_error')endedAttempt=false;return result;}return {status:'success',revoked:revoked.parse(result.value).data.revoked};};
 const remove:AccountDeleteAction=async(input,signal)=>{const parsed=deleteAccountInput.safeParse(input);if(!parsed.success)return staffFailure('invalid_request');if(deletionAttempt)return terminalUnknown();deletionAttempt=true;const result=await terminal('/api/v1/account/deletion',parsed.data,signal,value=>z.object({data:z.object({deleted:z.literal(true)})}).safeParse(value).success);if(result.status==='error'){if(result.code!=='connection_error')deletionAttempt=false;return result;}return {status:'success',deleted:true};};
 const logout:SignoutAction=async signal=>{try{if(!await confirmSession(identity,signal))return staffFailure('unauthenticated');const result=await signOut(signal,identity);return result.status==='success'?{status:'success'}:terminalUnknown();}catch{return terminalUnknown();}};
 return {revoke,remove,logout};
}
