import {observeRoute} from "@renewrelay/operations/telemetry";
import { read } from "@server/http";
import { runtime } from "@server/runtime";
import { requireRecentAuth } from "@renewrelay/domain/context";
import { DomainError } from "@renewrelay/domain/errors";
async function GETHandler(request:Request){return read(request,async actor=>{
 const session=await runtime().auth.api.getSession({headers:request.headers,query:{disableCookieCache:true}});
 if(!session||session.user.id!==actor.id)throw new DomainError(401,"unauthenticated","Sign in again.");
 const profile=await runtime().authDb.user.findUniqueOrThrow({where:{id:actor.id},select:{id:true,name:true,email:true,emailVerified:true,image:true,createdAt:true,updatedAt:true,twoFactorEnabled:true}});
 let recentAuth=true;try{requireRecentAuth(actor);}catch{recentAuth=false;}
 return {profile:{...profile,twoFactorEnabled:!!profile.twoFactorEnabled},access:{recentAuth,mfaVerified:actor.mfaVerified},currentSessionId:session.session.id};
});}

export const GET=observeRoute("/api/v1/account/context",GETHandler);
