import { setActor } from "@renewrelay/db/database";
import { z } from "zod";
import { write } from "@server/http";
import { runtime } from "@server/runtime";
import { once, requireRecentAuth } from "@renewrelay/domain/context";
import { revokeHostedSessions,accountDatabaseError } from "@renewrelay/integrations/supabase-account";
import { DomainError } from "@renewrelay/domain/errors";
const input = z.union([z.strictObject({ sessionId: z.string().min(1).max(128) }), z.strictObject({ all: z.literal(true) })]);
export function POST(request: Request) {
  return write(request, "account.sessions.revoke", input, async (cmd, input) => {
    requireRecentAuth(cmd.actor);
    if(runtime().hosted){
      if('sessionId' in input&&!z.uuid().safeParse(input.sessionId).success)throw new DomainError(400,'invalid_request','Use a valid session reference.');
      const session=await runtime().auth.api.getSession({headers:request.headers});
      if(!session||session.user.id!==cmd.actor.id)throw new DomainError(401,'unauthenticated','Sign in again.');
      try{return await runtime().authDb.$transaction(async tx=>{
        await setActor(tx,cmd.actor.id);
        return once(tx,cmd,'account',async()=>{
          const count=await revokeHostedSessions(tx,cmd.actor.id,session.session.id,'sessionId' in input?input.sessionId:null,'all' in input);
          await tx.identitySecurityEvent.create({data:{userId:cmd.actor.id,event:'sessions.revoked',details:{count}}});
          return {revoked:count};
        },true);
      });}catch(error){throw accountDatabaseError(error);}
    }
    return runtime().authDb.$transaction(async tx => {
      await setActor(tx, cmd.actor.id);
      return once(tx, cmd, "account", async () => {
        const result = await tx.session.deleteMany({ where: { userId: cmd.actor.id, ...("sessionId" in input ? { id: input.sessionId } : {}) } });
        await tx.identitySecurityEvent.create({ data: { userId: cmd.actor.id, event: "sessions.revoked", details: { count: result.count } } });
        return { revoked: result.count };
      }, true);
    });
  });
}
