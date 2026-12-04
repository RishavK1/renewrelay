import type { PrismaClient, Prisma } from "../db/generated/client";
import { setActor } from "../db/database";
import { DomainError } from "../domain/errors";

type AccountSession={id:string;createdAt:Date;expiresAt:Date;ipAddress:string|null;userAgent:string|null};
type AccountProvider={providerId:string;accountId:string;createdAt:Date;updatedAt:Date};
export async function hostedAccountSessions(db:PrismaClient,userId:string,sessionId:string,after:string|undefined,limit:number){
  try{return await db.$transaction(async tx=>{await setActor(tx,userId);return tx.$queryRaw<AccountSession[]>`SELECT * FROM renewrelay_private.account_sessions(${userId}::uuid,${sessionId}::uuid,${after??null}::uuid,${limit}::integer)`;});}
  catch(error){throw accountDatabaseError(error);}
}
export function hostedAccountProviders(db:PrismaClient,userId:string,sessionId:string){
  return db.$transaction(async tx=>{await setActor(tx,userId);return tx.$queryRaw<AccountProvider[]>`SELECT * FROM renewrelay_private.account_providers(${userId}::uuid,${sessionId}::uuid)`;});
}
export async function revokeHostedSessions(tx:Prisma.TransactionClient,userId:string,sessionId:string,target:string|null,all:boolean){
  const [row]=await tx.$queryRaw<{count:number}[]>`SELECT renewrelay_private.revoke_account_sessions(${userId}::uuid,${sessionId}::uuid,${target}::uuid,${all}::boolean) AS count`;
  return row?.count??0;
}
export async function resetHostedSessions(db:PrismaClient,userId:string,sessionId:string,finish:boolean){
  await db.$transaction(async tx=>{await setActor(tx,userId);
    if(finish)await tx.$queryRaw`SELECT renewrelay_private.finish_password_reset(${userId}::uuid,${sessionId}::uuid)::text`;
    else await tx.$queryRaw`SELECT renewrelay_private.prepare_password_reset(${userId}::uuid,${sessionId}::uuid)::text`;
  });
}
export async function deleteHostedAccount(db:PrismaClient,userId:string,sessionId:string,email:string){
  try{return await db.$transaction(async tx=>{await setActor(tx,userId);const [row]=await tx.$queryRaw<{deleted:boolean}[]>`SELECT renewrelay_private.delete_account(${userId}::uuid,${sessionId}::uuid,${email}) AS deleted`;return row?.deleted===true;});}
  catch(error){throw accountDatabaseError(error);}
}
export function accountDatabaseError(error:unknown){
  if(error&&typeof error==='object'&&'meta' in error&&error.meta&&typeof error.meta==='object'&&'driverAdapterError' in error.meta){
    const adapter=error.meta.driverAdapterError;
    if(adapter&&typeof adapter==='object'&&'cause' in adapter&&adapter.cause&&typeof adapter.cause==='object'&&'originalCode' in adapter.cause){
      if(adapter.cause.originalCode==='23503')return new DomainError(409,'identity_in_use','Resolve workspace memberships and retention before deleting this identity.');
      if(adapter.cause.originalCode==='42501')return new DomainError(403,'reauthentication_required','Sign in again before completing this action.');
      if(['22023','22P02'].includes(String(adapter.cause.originalCode)))return new DomainError(400,'invalid_cursor','Use a valid account or session reference.');
    }
  }
  return error;
}
