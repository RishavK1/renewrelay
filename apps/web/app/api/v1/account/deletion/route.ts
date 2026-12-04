import { z } from "zod";
import { write } from "@server/http";
import { runtime } from "@server/runtime";
import { setActor } from "@renewrelay/db/database";
import { requireRecentAuth } from "@renewrelay/domain/context";
import { DomainError } from "@renewrelay/domain/errors";
import { verifyPassword } from "@renewrelay/domain/passwords";
import { consumeRate } from "@renewrelay/domain/rate-limits";
import { hostedAccountProviders,deleteHostedAccount,revokeHostedSessions } from "@renewrelay/integrations/supabase-account";
import { createSupabaseIdentityClient,verifySupabaseIdentity } from "@renewrelay/integrations/supabase-identity";
const input = z.strictObject({ confirmEmail: z.email(), password: z.string().max(1024).default(''), confirm: z.literal(true) });
export function POST(request: Request) {
  return write(request, "account.delete", input, async (cmd, input) => {
    requireRecentAuth(cmd.actor);
    if (input.confirmEmail.toLowerCase() !== cmd.actor.email) throw new DomainError(409, "confirmation_mismatch", "Confirm your verified email address.");
    await consumeRate(runtime().db, runtime().decisionSecret, "account-delete/" + cmd.actor.id, 5, 600_000);
    const settings=runtime().hosted;
    if(settings){
      const session=await runtime().auth.api.getSession({headers:request.headers});
      if(!session||session.user.id!==cmd.actor.id)throw new DomainError(401,'unauthenticated','Sign in again.');
      const providers=await hostedAccountProviders(runtime().authDb,cmd.actor.id,session.session.id);
      if(providers.some(v=>v.providerId==='email')){
        if(!input.password||input.password.length>128)throw new DomainError(403,'invalid_credentials','Confirm your current password.');
        const client=createSupabaseIdentityClient(settings.url,settings.key);
        const proof=await client.auth.signInWithPassword({email:cmd.actor.email,password:input.password});
        if(proof.error||!proof.data.session)throw new DomainError(403,'invalid_credentials','The credentials could not be verified.');
        const identity=await verifySupabaseIdentity(client.auth,settings.url+'/auth/v1',proof.data.session.access_token);
        if(!identity||identity.userId!==cmd.actor.id)throw new DomainError(403,'invalid_credentials','The credentials could not be verified.');
        await runtime().authDb.$transaction(async tx=>{await setActor(tx,cmd.actor.id);await revokeHostedSessions(tx,cmd.actor.id,session.session.id,identity.sessionId,false);});
      }
      const deleted=await deleteHostedAccount(runtime().authDb,cmd.actor.id,session.session.id,input.confirmEmail);
      if(!deleted)throw new DomainError(503,'temporarily_unavailable','The deletion result could not be confirmed.');
      return {deleted:true};
    }
    await runtime().authDb.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM auth_users WHERE id = ${cmd.actor.id} FOR UPDATE`;
      const account = await tx.account.findFirst({ where: { userId: cmd.actor.id, providerId: "credential" } });
      if (!account?.password || !(await verifyPassword({ hash: account.password, password: input.password }))) {
        throw new DomainError(403, "invalid_credentials", "The credentials could not be verified.");
      }
      const retained = await runtime().db.$transaction(async business => {
        await setActor(business, cmd.actor.id);
        return business.membership.count({ where: { userId: cmd.actor.id } });
      });
      if (retained) throw new DomainError(409, "identity_in_use", "Resolve workspace memberships and retention before deleting this shared identity.");
      await tx.verification.deleteMany({ where: { OR: [{ value: cmd.actor.id }, { identifier: cmd.actor.id }] } });
      await tx.user.delete({ where: { id: cmd.actor.id } });
    });
    return { deleted: true };
  });
}
