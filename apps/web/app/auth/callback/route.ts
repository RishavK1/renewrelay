import {runtime} from "@server/runtime";
import {hostedAuthRequest,hostedSession,type HostedAuthRequest} from "@renewrelay/integrations/supabase-session";
import {limitRequest} from "@server/rate-limits";
import {observeRoute} from "@renewrelay/operations/telemetry";

async function GETHandler(request:Request){
 const current=runtime(),settings=current.hosted;
 const failure=()=>new Response(null,{status:303,headers:{Location:current.origin+'/login?oauth=failed','Cache-Control':'no-store'}});
 if(!settings||!settings.google)return failure();
 let context:HostedAuthRequest|undefined;
 try{
  await limitRequest(request,'auth');
  context=hostedAuthRequest(settings,request.headers);
  const params=new URL(request.url).searchParams;
  const code=params.get('code');
  if(params.has('error')||params.getAll('code').length!==1||!code||!/^[A-Za-z0-9_-]{16,2048}$/.test(code))return context.apply(failure());
  const exchanged=await context.client.auth.exchangeCodeForSession(code);
  if(exchanged.error||!await hostedSession(context,settings,current.authDb))return context.apply(failure());
  return context.apply(new Response(null,{status:303,headers:{Location:current.origin+'/workspaces'}}));
 }catch{return context?context.apply(failure()):failure();}
}
export const GET=observeRoute('/auth/callback',GETHandler);
