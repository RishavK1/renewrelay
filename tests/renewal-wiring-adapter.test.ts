import test from "node:test";
import assert from "node:assert/strict";
import { renewalReads, renewalCreateAction, renewalReviseAction, renewalActivateAction } from "../apps/web/components/renewals/renewal-action";
import { createRenewal } from "../packages/contracts/renewals";
const wid = "10000000-0000-4000-8000-000000000001", clientId = "20000000-0000-4000-8000-000000000001", itemId = "30000000-0000-4000-8000-000000000001", id = "40000000-0000-4000-8000-000000000001";
const session = { user: { id: "one", emailVerified: true, twoFactorEnabled: false }, session: { userId: "one" } };
const input = createRenewal.parse({ clientId, operatorId: "one", service: "Synthetic hosting", provider: "Provider", payer: "client", currency: "INR", recurrence: "once", expiryOn: "2027-02-28", respondBy: "2027-02-01" });
const { clientId: _clientId, recurrence: _recurrence, mode: _mode, ...terms } = input;
const cycle = { ...terms, workspaceId: wid, id, itemId, sequence: 1, version: 1, state: "open", timezone: "Asia/Kolkata", nextActionOn: input.respondBy, overdue: false, providerNoticeMissed: false, intendedAction: null, blockedReason: null, billingStatus: "not_applicable", closedAt: null, performedOn: null, providerReference: null, outcomeNote: null, invoiceReference: null };
const item = { workspaceId: wid, id: itemId, clientId, operatorId: "one", service: input.service, provider: input.provider, recurrence: input.recurrence, version: 1, archivedAt: null };
const detail = { item, cycle, clientName: "Client", operatorLabel: "one@example.test", allowedActions: ["revise"], suggestedNext: null };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const signal = new AbortController().signal;
test("renewal reads enforce scoped detail associations, named queue projection and opaque cursors", async t => {
  let queue: Response[] = []; const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request) => { paths.push(String(path)); const r = queue.shift(); assert.ok(r); return r; });
  const reads = renewalReads("one", wid);
  queue = [json(session), json({ data: detail }), json(session)]; assert.equal((await reads.detail(id, signal)).status, "success");
  assert.equal(paths[1], `/api/v1/workspaces/${wid}/cycles/${id}`);
  for (const changed of [{ ...detail, item: { ...item, workspaceId: clientId } }, { ...detail, cycle: { ...cycle, itemId: clientId } }, { ...detail, cycle: { ...cycle, id: clientId } }]) {
    queue = [json(session), json({ data: changed }), json(session)]; assert.equal((await reads.detail(id, signal)).status, "error");
  }
  queue = [json(session), json({ data: detail }), json(null)]; assert.equal((await reads.detail(id, signal)).status, "error");
  queue = [json(session), json({ data: { items: [{ ...cycle, clientId, clientName: "Client", operatorLabel: "one@example.test" }], nextCursor: "opaque_cursor" } }), json(session)]; assert.equal((await reads.list({ limit: 25, provider: "Provider" }, signal)).status, "success"); assert.ok(paths.at(-2)?.includes("provider=Provider"));
  queue = [json(session), json({ data: { items: [], nextCursor: "cursor" } }), json(session)]; assert.equal((await reads.list({ limit: 25 }, signal)).status, "error");
  queue = [json(session), json({ data: { items: [{ userId: "one", label: "one@example.test" }], nextCursor: "other" } }), json(session)]; assert.equal((await reads.operators(undefined, signal)).status, "error");
});
test("renewal create retains exact key/body through committed-but-lost response and subsequent denials", async t => {
  let queue: (Response | Error)[] = []; const writes: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (_: string | URL | Request, init?: RequestInit) => { if (init?.method === "POST") writes.push(init); const r = queue.shift(); assert.ok(r); if (r instanceof Error) throw r; return r; });
  const action = renewalCreateAction("one", wid);
  queue = [json(session), new Error("lost")]; assert.equal((await action(input, signal)).status, "error");
  const changed = await action({ ...input, service: "Other" }, signal); assert.equal(changed.status === "error" && changed.code, "idempotency_conflict");
  queue = [json(session), json({ error: { code: "workspace_read_only" } }, 403), json(session)]; const denied = await action(input, signal); assert.equal(denied.status === "error" && denied.code, "connection_error");
  queue = [json(session), json({ data: { item, cycle: { ...cycle, workspaceId: clientId } } }), json(session)]; assert.equal((await action(input, signal)).status, "error");
  queue = [json(session), json({ data: { item, cycle } }), json(session)]; assert.equal((await action(input, signal)).status, "success");
  assert.equal(new Set(writes.map(write => new Headers(write.headers).get("Idempotency-Key"))).size, 1); assert.equal(new Set(writes.map(write => write.body)).size, 1);
});
test("revision binds cycle route and expected version, rejects false success, and retries original command", async t => {
  let queue: Response[] = []; const calls: { path: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request, init?: RequestInit) => { calls.push({ path: String(path), init }); const r = queue.shift(); assert.ok(r); return r; });
  const { operatorId: _operatorId, ...editable } = terms;
  const action = renewalReviseAction("one", wid, id), command = { operation: "revise" as const, input: { ...editable, expectedVersion: 1, service: "Updated" } };
  queue = [json(session), json({ data: { ...cycle, service: "Updated", version: 1 } }), json(session)]; assert.equal((await action(command, signal)).status, "error");
  queue = [json(session), json({ data: { ...cycle, service: "Updated", version: 2 } }), json(session)]; assert.equal((await action(command, signal)).status, "success");
  const writes = calls.filter(call => call.init?.method === "PATCH"); assert.equal(writes.length, 2); assert.equal(writes[0]?.path, `/api/v1/workspaces/${wid}/cycles/${id}`); assert.equal(writes[0]?.init?.body, writes[1]?.init?.body); assert.equal(new Headers(writes[0]?.init?.headers).get("Idempotency-Key"), new Headers(writes[1]?.init?.headers).get("Idempotency-Key"));
});

test("activation validates the scoped open receipt and retains original key through an uncertain result", async t => {
  let queue: (Response | Error)[] = []; const writes: {path:string;init:RequestInit}[]=[];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request, init?: RequestInit) => { if(init?.method === "POST") writes.push({path:String(path),init}); const r=queue.shift();assert.ok(r);if(r instanceof Error)throw r;return r; });
  const action=renewalActivateAction("one",wid,id), command={operation:"activate" as const,input:{expectedVersion:1}};
  queue=[json(session),new Error("lost reply")];assert.equal((await action(command,signal)).status,"error");
  const changed=await action({...command,input:{expectedVersion:2}},signal);assert.equal(changed.status==="error"&&changed.code,"idempotency_conflict");
  queue=[json(session),json({error:{code:"workspace_read_only"}},403),json(session)];const denied=await action(command,signal);assert.equal(denied.status==="error"&&denied.code,"connection_error");
  for(const invalid of [{...cycle,version:2,state:"draft"},{...cycle,version:2,workspaceId:clientId},{...cycle,version:1},{...cycle,version:2,id:clientId},{...cycle,version:2,closedAt:new Date().toISOString()}]) {
    queue=[json(session),json({data:invalid}),json(session)];assert.equal((await action(command,signal)).status,"error");
  }
  queue=[json(session),json({data:{...cycle,version:2}}),json(session)];assert.deepEqual(await action(command,signal),{status:"success",version:2});
  assert.ok(writes.every(write=>write.path===`/api/v1/workspaces/${wid}/cycles/${id}/activate`));assert.ok(writes.every(write=>write.init.body===JSON.stringify({expectedVersion:1})));
  assert.equal(new Set(writes.map(write=>new Headers(write.init.headers).get("Idempotency-Key"))).size,1);
});
test("activation rejects wrong operations and preserves identity checks before and after write", async t => {
  let queue: Response[]=[];let writes=0;
  t.mock.method(globalThis,"fetch",async (_:string|URL|Request,init?:RequestInit)=>{if(init?.method==="POST")writes++;const r=queue.shift();assert.ok(r);return r;});
  const action=renewalActivateAction("one",wid,id),command={operation:"activate" as const,input:{expectedVersion:1}};
  assert.equal((await action({operation:"record-offline",input:{expectedVersion:1,action:"renew",source:"test",instructedOn:"2026-12-02",reason:"test"}},signal)).status,"error");assert.equal(writes,0);
  queue=[json(null)];const absent=await action(command,signal);assert.equal(absent.status==="error"&&absent.code,"unauthenticated");assert.equal(writes,0);
  queue=[json(session),json({data:{...cycle,version:2}}),json(null)];const changed=await action(command,signal);assert.equal(changed.status==="error"&&changed.code,"connection_error");assert.equal(writes,1);
});

test("simultaneous activation calls send only one write",async t=>{
  const queue=[json(session),json({data:{...cycle,version:2}}),json(session)];let writes=0;
  t.mock.method(globalThis,"fetch",async (_:string|URL|Request,init?:RequestInit)=>{if(init?.method==="POST")writes++;const r=queue.shift();assert.ok(r);return r;});
  const action=renewalActivateAction("one",wid,id),command={operation:"activate" as const,input:{expectedVersion:1}};
  const first=action(command,signal),duplicate=await action(command,signal);assert.equal(duplicate.status,"error");assert.equal((await first).status,"success");assert.equal(writes,1);
});

test("staff workflow adapters bind every command to its scope, schema, method and receipt", async t => {
  const { workflowActions } = await import("../apps/web/components/renewals/workflow-action");
  let queue: Response[] = []; const writes: {path:string;init:RequestInit}[]=[];
  t.mock.method(globalThis,"fetch",async (path:string|URL|Request,init?:RequestInit)=>{if(init?.method==="POST"||init?.method==="PATCH")writes.push({path:String(path),init});const r=queue.shift();assert.ok(r);return r;});
  const now="2026-12-02T10:00:00.000Z";
  const actions=()=>workflowActions("one",wid,id,itemId);
  const run=async (call:()=>Promise<unknown>,receipt:unknown,path:string,method:string)=>{queue=[json(session),json({data:receipt}),json(session)];const result=await call() as {status:string};assert.equal(result.status,"success");assert.equal(writes.at(-1)?.path,`/api/v1/workspaces/${wid}${path}`);assert.equal(writes.at(-1)?.init.method,method);assert.equal(new Headers(writes.at(-1)?.init.headers).get("X-RenewRelay-Identity"),"one");};
  await run(()=>actions().edit({operation:"record-offline",input:{expectedVersion:1,action:"renew",source:"Email",instructedOn:"2026-12-02",reason:"Confirmed"}},signal),{...cycle,version:2,state:"ready",intendedAction:"renew"},`/cycles/${id}/record-offline`,"POST");
  await run(()=>actions().readiness({operation:"ready",input:{expectedVersion:1,action:"cancel",reason:"No approval required"}},signal),{...cycle,version:2,state:"ready",intendedAction:"cancel"},`/cycles/${id}/ready`,"POST");
  await run(()=>actions().readiness({operation:"blocker",input:{expectedVersion:1,blocked:true,reason:"Waiting on provider"}},signal),{...cycle,version:2,state:"ready",blockedReason:"Waiting on provider"},`/cycles/${id}/blocker`,"PATCH");
  await run(()=>actions().follow({operation:"clear-blocker",input:{expectedVersion:1,blocked:false,reason:"Provider replied"}},signal),{...cycle,version:2,state:"ready"},`/cycles/${id}/blocker`,"PATCH");
  const completed={...cycle,version:2,state:"renewed",closedAt:now,performedOn:"2026-12-02",providerReference:"P-1"};
  await run(()=>actions().follow({operation:"complete",input:{expectedVersion:1,outcome:"renewed",performedOn:"2026-12-02",providerReference:"P-1"}},signal),{cycle:completed,successor:null},`/cycles/${id}/complete`,"POST");
  await run(()=>actions().follow({operation:"billing",input:{expectedVersion:1,status:"invoiced",invoiceReference:"I-1"}},signal),{...completed,payer:"agency",rebillable:true,billingStatus:"invoiced",invoiceReference:"I-1"},`/cycles/${id}/billing`,"PATCH");
  await run(()=>actions().organization({operation:"correct",input:{expectedVersion:1,correction:"Clarify the recorded provider reference"}},signal),completed,`/cycles/${id}/correct`,"POST");
  await run(()=>actions().organization({operation:"assignment",input:{expectedVersion:1,operatorId:"two",recurrence:"yearly"}},signal),{...item,version:2,operatorId:"two",recurrence:"yearly"},`/items/${itemId}`,"PATCH");
  await run(()=>actions().organization({operation:"withdraw",input:{expectedVersion:1,reason:"Tracking stopped"}},signal),{...cycle,version:2,state:"withdrawn",closedAt:now,outcomeNote:"Tracking stopped"},`/cycles/${id}/withdraw`,"POST");
  await run(()=>actions().organization({operation:"archive",input:{expectedVersion:1,abandonReason:"Tracking stopped"}},signal),{...item,version:2,archivedAt:now},`/items/${itemId}/archive`,"POST");
});

test("completion rejects wrong successors and preserves one key/body across uncertain results and denials", async t=>{
  const { workflowActions }=await import("../apps/web/components/renewals/workflow-action");
  let queue:(Response|Error)[]=[];const writes:RequestInit[]=[];
  t.mock.method(globalThis,"fetch",async (_:string|URL|Request,init?:RequestInit)=>{if(init?.method==="POST")writes.push(init);const r=queue.shift();assert.ok(r);if(r instanceof Error)throw r;return r;});
  const action=workflowActions("one",wid,id,itemId).follow;
  const next={expiryOn:"2028-02-28",noticeBy:null,respondBy:null};
  const command={operation:"complete" as const,input:{expectedVersion:1,outcome:"renewed" as const,performedOn:"2026-12-02",note:"Provider confirmation",next}};
  queue=[json(session),new Error("lost")];assert.equal((await action(command,signal)).status,"error");
  assert.equal((await action({...command,input:{...command.input,note:"Different"}},signal)).status,"error");
  queue=[json(session),json({error:{code:"workspace_read_only"}},403),json(session)];const denied=await action(command,signal);assert.equal(denied.status==="error"&&denied.code,"connection_error");
  const completed={...cycle,version:2,state:"renewed",closedAt:"2026-12-02T10:00:00.000Z",performedOn:command.input.performedOn,outcomeNote:command.input.note};
  const successor={...cycle,...next,id:clientId,sequence:2,nextActionOn:next.expiryOn};
  for(const bad of [null,{...successor,itemId:clientId},{...successor,workspaceId:clientId},{...successor,sequence:3},{...successor,expiryOn:"2029-02-28"}]){queue=[json(session),json({data:{cycle:completed,successor:bad}}),json(session)];assert.equal((await action(command,signal)).status,"error");}
  queue=[json(session),json({data:{cycle:completed,successor}}),json(session)];assert.deepEqual(await action(command,signal),{status:"success",version:2,successorId:clientId});
  assert.equal(new Set(writes.map(w=>w.body)).size,1);assert.equal(new Set(writes.map(w=>new Headers(w.headers).get("Idempotency-Key"))).size,1);
});

test("workflow rejects unauthenticated writes, wrong item receipts and malformed history cursors",async t=>{
  const {workflowActions}=await import("../apps/web/components/renewals/workflow-action");let queue:Response[]=[];let writes=0;
  t.mock.method(globalThis,"fetch",async (_:string|URL|Request,init?:RequestInit)=>{if(init?.method==="POST"||init?.method==="PATCH")writes++;const r=queue.shift();assert.ok(r);return r;});
  const action=workflowActions("one",wid,id,itemId).organization, command={operation:"assignment" as const,input:{expectedVersion:1,recurrence:"monthly" as const}};
  queue=[json(null)];assert.equal((await action(command,signal)).status,"error");assert.equal(writes,0);
  queue=[json(session),json({data:{...item,id:clientId,version:2,recurrence:"monthly"}}),json(session)];assert.equal((await action(command,signal)).status,"error");
  queue=[json(session),json({data:{...item,version:2,recurrence:"monthly"}}),json(session)];assert.equal((await action(command,signal)).status,"success");
  queue=[json(session),json({data:{items:[],nextCursor:id}}),json(session)];assert.equal((await renewalReads("one",wid).history(id,undefined,signal)).status,"error");
  assert.equal((await renewalReads("one",wid).history(id,"not-a-uuid",signal)).status,"error");
});
