import {observeRoute} from "@renewrelay/operations/telemetry";
import {setTimeout as wait} from "node:timers/promises";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {runtime} from "@server/runtime";
import {readJsonText} from "@server/http";
import {limitRequest} from "@server/rate-limits";
import {legacyFixtureHandler} from "@server/legacy-auth-handler";
import {DomainError} from "@renewrelay/domain/errors";
import {consumeRate} from "@renewrelay/domain/rate-limits";
import {setActor} from "@renewrelay/db/database";
import {hostedAuthRequest,hostedSession,providerTokenHash,type HostedAuthRequest} from "@renewrelay/integrations/supabase-session";
import {createSupabaseIdentityClient,verifySupabaseRecoveryIdentity} from "@renewrelay/integrations/supabase-identity";
import {revokeHostedSessions,resetHostedSessions} from "@renewrelay/integrations/supabase-account";

const readPaths=new Set(["/api/auth/get-session"]);
const writePaths=new Set(["/api/auth/sign-up/email","/api/auth/sign-in/email","/api/auth/sign-out","/api/auth/send-verification-email","/api/auth/request-password-reset","/api/auth/reset-password","/api/auth/verify-email","/api/auth/sign-in/google"]);
const email=z.email().max(254).transform(v=>v.toLowerCase());
const credentials=z.strictObject({email,password:z.string().min(1).max(128)});
const signup=credentials.extend({name:z.string().trim().min(1).max(120),password:z.string().min(12).max(128)});
function providerError(error:{status?:number;code?:string}|null,login=false){
 if(!error)return;
 if(error.status===429)throw new DomainError(429,'rate_limited','Too many attempts. Wait before trying again.');
 if(error.code==='email_not_confirmed')throw new DomainError(403,'EMAIL_NOT_VERIFIED','Verify your email address before signing in.');
 if(login&&[400,401,403,422].includes(error.status??0))throw new DomainError(401,'invalid_credentials','The email or password could not be verified.');
 throw new DomainError(503,'temporarily_unavailable','The request could not be completed. Try again shortly.');
}
function parse<S extends z.ZodType>(schema:S,value:unknown):z.output<S>{const v=schema.safeParse(value);if(!v.success)throw new DomainError(400,'invalid_request','Check the request fields.');return v.data;}
async function handle(request:Request){
 const started=performance.now();let context:HostedAuthRequest|undefined;
 try{
  const current=runtime();
  if(current.legacyAuth)return legacyFixtureHandler(request);
  const settings=current.hosted;if(!settings)throw new Error('Hosted authentication is required.');
  const path=new URL(request.url).pathname;
  if(request.method==='GET'?!readPaths.has(path):!writePaths.has(path))throw new DomainError(404,'not_found','The requested resource was not found.');
  await limitRequest(request,path==='/api/auth/get-session'?'session':'auth');
  context=hostedAuthRequest(settings,request.headers);
  if(request.method==='GET')return context.apply(Response.json(await hostedSession(context,settings,current.authDb)));
  if(request.headers.get('origin')!==current.origin)throw new DomainError(403,'invalid_origin','Use the configured origin.');
  const raw=await readJsonText(request);let input:unknown;try{input=JSON.parse(raw);}catch{throw new DomainError(400,'invalid_json','Send a JSON object.');}
  const client=context.client;
  let result:unknown={status:true};
  if(path==='/api/auth/sign-in/email'){
   const value=parse(credentials,input);
   await consumeRate(current.db,current.decisionSecret,'identity-login/'+value.email,10,600_000);
   const signed=await client.auth.signInWithPassword(value);providerError(signed.error,true);
   const session=await hostedSession(context,settings,current.authDb);
   if(!session)throw new DomainError(401,'unauthenticated','Sign in again to continue.');
   result={user:session.user};
  }else if(path==='/api/auth/sign-up/email'){
   const value=parse(signup,input);
   await consumeRate(current.db,current.decisionSecret,'identity-verification/'+value.email,3,600_000);
   const isolated=createSupabaseIdentityClient(settings.url,settings.key);
   const created=await isolated.auth.signUp({email:value.email,password:value.password,options:{data:{full_name:value.name}}});
   if(created.error&&created.error.code!=='user_already_exists')providerError(created.error);
   // Same response for new/existing identities; never expose provider tokens.
   result={user:null,token:null};
  }else if(path==='/api/auth/send-verification-email'||path==='/api/auth/request-password-reset'){
   const value=parse(z.strictObject({email}),input),reset=path.endsWith('request-password-reset');
   await consumeRate(current.db,current.decisionSecret,(reset?'identity-reset/':'identity-verification/')+value.email,3,600_000);
   const isolated=createSupabaseIdentityClient(settings.url,settings.key);
   const response=reset?await isolated.auth.resetPasswordForEmail(value.email):await isolated.auth.resend({type:'signup',email:value.email});
   if(response.error?.status===429)providerError(response.error);
   // Unknown addresses and provider delivery failures cannot become enumeration oracles.
   if(response.error)console.error('RenewRelay identity email request was not confirmed',{operation:reset?'reset':'verification'});
  }else if(path==='/api/auth/verify-email'){
   const value=parse(z.strictObject({token:providerTokenHash}),input);
   const isolated=createSupabaseIdentityClient(settings.url,settings.key);
   const verified=await isolated.auth.verifyOtp({token_hash:value.token,type:'signup'});
   if(verified.error)throw new DomainError(400,'INVALID_TOKEN','This verification link is invalid or expired.');
   // Verification confirms the address but does not create an application session.
   if(verified.data.session){const ended=await isolated.auth.signOut({scope:'local'});providerError(ended.error);}
  }else if(path==='/api/auth/reset-password'){
   const value=parse(z.strictObject({token:providerTokenHash,newPassword:z.string().min(12).max(128)}),input);
   const isolated=createSupabaseIdentityClient(settings.url,settings.key);
   const recovered=await isolated.auth.verifyOtp({token_hash:value.token,type:'recovery'});
   if(recovered.error||!recovered.data.session)throw new DomainError(400,'INVALID_TOKEN','This reset link is invalid or expired.');
   const recovery=await verifySupabaseRecoveryIdentity(isolated.auth,settings.url+'/auth/v1',recovered.data.session.access_token);
   if(!recovery)throw new DomainError(400,'INVALID_TOKEN','This reset link is invalid or expired.');
   await resetHostedSessions(current.authDb,recovery.userId,recovery.sessionId,false);
   const changed=await isolated.auth.updateUser({password:value.newPassword});providerError(changed.error);
   await resetHostedSessions(current.authDb,recovery.userId,recovery.sessionId,true);
   context.clear();
  }else if(path==='/api/auth/sign-out'){
   parse(z.strictObject({}),input);
   const session=await hostedSession(context,settings,current.authDb);
   const expected=request.headers.get('X-RenewRelay-Identity');
   if(expected&&(!session||session.user.id!==expected))throw new DomainError(401,'unauthenticated','Your account session changed.');
   if(session)await current.authDb.$transaction(async tx=>{await setActor(tx,session.user.id);await revokeHostedSessions(tx,session.user.id,session.session.id,session.session.id,false);});
   context.clear();
  }else{
   parse(z.strictObject({}),input);
   if(!settings.google)throw new DomainError(503,'provider_unavailable','Google sign-in is not available yet. Use email and password.');
   const response=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:settings.origin+'/auth/callback',skipBrowserRedirect:true,scopes:'openid email profile'}});
   providerError(response.error);if(!response.data.url)throw new Error('OAuth redirect unavailable.');
   result={url:response.data.url};
  }
  await wait(Math.max(0,250-(performance.now()-started)));
  return context.apply(Response.json(result));
 }catch(error){
  const domain=error instanceof DomainError?error:new DomainError(503,'temporarily_unavailable','The request could not be completed. Try again shortly.');
  if(!(error instanceof DomainError))console.error('RenewRelay hosted identity operation failed',{name:error instanceof Error?error.name:'UnknownError'});
  const response=Response.json({error:{code:domain.code,message:domain.message,requestId:randomUUID()}},{status:domain.status,headers:{'Cache-Control':'no-store',...(domain.status===429?{'Retry-After':String(domain.retryAfter)}:{})}});
  return context?context.apply(response):response;
 }
}
export const GET=observeRoute('/api/auth/{action}',handle);
export const POST=observeRoute('/api/auth/{action}',handle);
