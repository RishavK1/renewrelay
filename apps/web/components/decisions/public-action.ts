import { z } from "zod";
import { uuid, timezone, version } from "../../../../packages/contracts/api";
import { dateOnly, createRenewal } from "../../../../packages/contracts/renewals";
import { sessionResponse, type PublicDecisionAction, type DecisionFailure } from "../../../../packages/ui/decisions/contracts";
export const decisionTermsView = z.object({ requestId: uuid, revision: version, issuer:z.string().min(1).max(120), service:createRenewal.shape.service, currency:createRenewal.shape.currency, amountMinor:z.number().int().min(0).max(2147483647),term:z.string().min(1).max(160),respondBy:dateOnly,timezone,expiryOn:dateOnly.nullable(),noticeBy:dateOnly.nullable(),note:z.string().max(1000).nullable(),version,decided:z.boolean() });
const messages:Record<string,string>={decision_session_required:"Open the latest decision link from your email to continue.",decision_session_expired:"This secure session expired. Open the decision link from your email again.",invalid_csrf:"This tab no longer matches the secure request. Open the latest email link again.",decision_unavailable:"This request has expired, changed or already been replaced. Contact the team for the current request.",stale_version:"The renewal changed while you were reviewing it. Open the latest request before responding.",already_decided:"A final decision is already recorded. Contact the team if you need to change it.",idempotency_conflict:"This response conflicts with an earlier attempt. Contact the team to confirm what was recorded.",otp_required:"Request a fresh email code before continuing.",invalid_code:"That code is incorrect. Enter the latest 6-digit code from your email.",recipient_suppressed:"Email delivery to this address is unavailable. Contact the team to update it.",workspace_read_only:"This request is temporarily unavailable. Contact the team that sent it.",workspace_deleting:"This request is no longer available. Contact the team that sent it.",invalid_request:"Check your code or response before trying again.",temporarily_unavailable:"The request couldn’t be loaded. Check your connection and try again."};
const failure=(code:string):DecisionFailure=>({status:"error",code,message:messages[code]??messages.temporarily_unavailable!});
const unknown=():DecisionFailure=>({status:"error",code:"connection_error",message:"The result couldn’t be confirmed. Retry your original response before making another choice. If you leave this tab, ask the team to confirm what was recorded."});
async function rejected(response:Response,value:unknown){if(response.status===429){const n=Number(response.headers.get("Retry-After")??60);return {status:"error" as const,code:"rate_limited",message:"Too many attempts. Wait before trying again.",retryAfterSeconds:Number.isFinite(n)?Math.max(1,Math.min(3600,Math.ceil(n))):60};}const e=z.object({error:z.object({code:z.string()})}).safeParse(value);return failure(e.success&&Object.hasOwn(messages,e.data.error.code)?e.data.error.code:response.status>=500?"temporarily_unavailable":"decision_unavailable");}
export function publicDecisionSession(csrf:string){
 const valid=/^[\w-]{43}$/.test(csrf);let requestId:string|undefined,attempt:{body:string;key:string}|null=null,busy=false;
 async function post(path:string,body:string,key:string,signal:AbortSignal){const response=await fetch('/api/v1/decisions/session/'+path,{method:"POST",credentials:"same-origin",cache:"no-store",signal,headers:{"Content-Type":"application/json","X-CSRF-Token":csrf,"Idempotency-Key":key},body});const value:unknown=await response.json().catch(()=>null);return {response,value};}
 async function read(abort:AbortSignal){if(!valid)return failure("decision_session_required");const signal=AbortSignal.any([abort,AbortSignal.timeout(20_000)]);try{const {response,value}=await post("preview","{}",crypto.randomUUID(),signal);if(!response.ok)return rejected(response,value);const parsed=z.object({data:decisionTermsView}).safeParse(value);if(!parsed.success)return failure("temporarily_unavailable");if(requestId&&requestId!==parsed.data.data.requestId)return failure("invalid_csrf");requestId=parsed.data.data.requestId;return {status:"success" as const,terms:parsed.data.data};}catch{return failure("temporarily_unavailable");}}
 const action:PublicDecisionAction=async(command,abort)=>{
  if(!valid||!requestId)return failure("decision_session_required");
  const parsed=command.operation==="respond"?sessionResponse.safeParse(command.input):command.operation==="verify-code"?z.string().regex(/^\d{6}$/).safeParse(command.code):command.operation==="start-code"?z.object({}).safeParse({}):null;
  if(!parsed?.success)return failure("invalid_request");
  const body=JSON.stringify(command.operation==="respond"?parsed.data:command.operation==="verify-code"?{code:parsed.data}:{});
  if(attempt&&(command.operation!=="respond"||attempt.body!==body))return failure("idempotency_conflict");if(busy)return unknown();busy=true;
  const signal=AbortSignal.any([abort,AbortSignal.timeout(20_000)]);
  try{
   const before=await read(signal);if(before.status==="error")return attempt?unknown():before;
   const key=command.operation==="respond"?(attempt??={body,key:crypto.randomUUID()}).key:crypto.randomUUID();
   const {response,value}=await post(command.operation==="respond"?"respond":command.operation==="verify-code"?"otp/verify":"otp/start",body,key,signal);
   if(!response.ok){const error=await rejected(response,value);if(command.operation==="respond"&&response.status>=500)return unknown();if(command.operation==="respond"&&attempt){if(error.code==="idempotency_conflict")return error;/* A definitive first rejection can release the command; prior uncertainty cannot. */if(uncertain)return {...unknown(),retryAfterSeconds:error.retryAfterSeconds};attempt=null;}return error;}
   const after=await read(signal);if(after.status==="error")return command.operation==="respond"?unknown():after;
   if(command.operation==="respond"){
    const receipt=z.object({data:z.object({id:uuid,choice:sessionResponse.shape.choice,version})}).safeParse(value);
    if(!receipt.success||receipt.data.data.choice!==command.input.choice||receipt.data.data.version!==command.input.expectedVersion+(command.input.choice==="question"?0:1))return unknown();attempt=null;uncertain=false;return {status:"success",kind:"responded",response:receipt.data.data};
   }
   const receipt=command.operation==="start-code"?z.object({data:z.object({sent:z.literal(true)})}).safeParse(value):z.object({data:z.object({verified:z.literal(true)})}).safeParse(value);
   return receipt.success?{status:"success",kind:command.operation==="start-code"?"code-started":"verified"}:failure("temporarily_unavailable");
  }catch{return command.operation==="respond"?unknown():failure("temporarily_unavailable");}finally{if(attempt)uncertain=true;busy=false;}
 };
 let uncertain=false;
 return {read,action};
}
