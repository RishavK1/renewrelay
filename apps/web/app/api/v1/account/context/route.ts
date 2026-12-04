import {observeRoute} from "@renewrelay/operations/telemetry";
import { read } from "@server/http";
import { runtime } from "@server/runtime";
import { requireRecentAuth } from "@renewrelay/domain/context";
import { DomainError } from "@renewrelay/domain/errors";
import { hostedAccountProviders } from "@renewrelay/integrations/supabase-account";
async function GETHandler(request:Request){return read(request,async actor=>{
 const session=await runtime().auth.api.getSession({headers:request.headers,query:{disableCookieCache:true}});
 if(!session||session.user.id!==actor.id)throw new DomainError(401,"unauthenticated","Sign in again.");
 const profile=await runtime().authDb.user.findUniqueOrThrow({where:{id:actor.id},select:{id:true,name:true,email:true,emailVerified:true,image:true,createdAt:true,updatedAt:true}});
 let recentAuth=true;try{requireRecentAuth(actor);}catch{recentAuth=false;}
 const providers=runtime().hosted?await hostedAccountProviders(runtime().authDb,actor.id,session.session.id):null;
 return {profile,access:{recentAuth,passwordRequired:providers?providers.some(v=>v.providerId==='email'):true},currentSessionId:session.session.id};
});}

export const GET=observeRoute("/api/v1/account/context",GETHandler);
