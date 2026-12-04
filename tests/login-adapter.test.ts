import assert from "node:assert/strict";
import test from "node:test";
import { loginAction, sessionState, signOut } from "../apps/web/components/auth/login-action";
const user = { id: "synthetic", emailVerified: true };
const session = { userId: "synthetic" };
test("session routing requires matching verified identity without authenticator state", () => {
 assert.equal(sessionState(null), "absent");
 assert.equal(sessionState({user,session:{userId:"foreign"}}),"absent");
 assert.equal(sessionState({user:{...user,emailVerified:false},session}),"unverified");
 assert.equal(sessionState({user,session}),"ready");
});
test("password sign-in confirms the authoritative session directly; errors and signout stay safe",async t=>{
 let queue:Response[]=[];const calls:RequestInit[]=[];
 t.mock.method(globalThis,"fetch",async (_:unknown,init?:RequestInit)=>{if(init)calls.push(init);const response=queue.shift();assert.ok(response);return response;});
 const json=(value:unknown,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers});
 const command={operation:"sign-in",email:"synthetic@example.test",password:"Synthetic-password-42"} as const,signal=new AbortController().signal;
 queue=[json({user}),json({user,session})];assert.deepEqual(await loginAction(command,signal),{status:"success",next:"auth-complete"});assert.equal(calls[0]?.credentials,"same-origin");
 queue=[json({user}),json(null)];assert.equal((await loginAction(command,signal)).status,"error");
 queue=[json({code:"EMAIL_NOT_VERIFIED"},403)];const verification=await loginAction(command,signal);assert.equal(verification.status==='error'&&verification.code,"email_unverified");
 queue=[json({message:"private"},429,{"Retry-After":"13"})];const rate=await loginAction(command,signal);assert.equal(rate.status==='error'&&rate.retryAfterSeconds,13);
 queue=[json({message:"private"},500)];assert.ok(!JSON.stringify(await loginAction(command,signal)).includes('private'));
 queue=[json({success:true}),json({user,session})];assert.equal((await signOut(signal)).status,"error");
 queue=[json({success:true}),json(null)];assert.equal((await signOut(signal)).status,"success");
});
