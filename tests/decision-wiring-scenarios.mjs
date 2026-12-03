import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {InviteCredentials} from "../packages/domain/invite-credentials.ts";
import {openDatabase} from "../packages/db/database.ts";
import {processDecisionMail} from "../apps/worker/decision-mail.ts";
import {transactionalMailer} from "../packages/integrations/transactional-mail.ts";
import {addDays,localToday} from "../packages/domain/renewal-dates.ts";
export async function decisionWiringScenarios(t,{api,db,member,empty,ids,messages,inviteKey,origin}){
 const wid=ids[0],root=`/api/v1/workspaces/${wid}`,headers={Cookie:member.cookie,"X-RenewRelay-Identity":member.id};
 const data=async response=>{const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value.data;};
 const send=(path,body,key=randomUUID())=>api(root+path,body,{...headers,"Idempotency-Key":key});
 const read=path=>api(root+path,undefined,headers);
 const worker=openDatabase(process.env.WORKER_DATABASE_URL,1);t.after(()=>worker.$disconnect());
 const credentials=new InviteCredentials(Buffer.from(inviteKey,"base64url"));
 let cycle,contact,requestId,token,cookie,csrf,responseId;
 const clientEmail=`decision-wire-${randomUUID()}@example.test`,today=localToday("Asia/Kolkata");
 const publicPost=(path,body={},key=randomUUID(),extra={})=>api('/api/v1/decisions/session/'+path,body,{Cookie:cookie,"X-CSRF-Token":csrf,"Idempotency-Key":key,...extra});
 await t.test("decision request wiring queues one real local delivery and keeps staff/client scope",async()=>{
  const client=await data(await send('/clients',{name:'Decision wiring customer'}));contact=await data(await send(`/clients/${client.id}/contacts`,{name:'Synthetic recipient',email:clientEmail}));
  const created=await data(await send('/items',{clientId:client.id,operatorId:member.id,service:'Decision wiring hosting',provider:'Synthetic provider',expiryOn:addDays(today,90),noticeBy:addDays(today,60),respondBy:addDays(today,30),payer:'agency',rebillable:true,currency:'INR',supplierCostMinor:1234567,clientQuoteMinor:0,term:'Annual service',recurrence:'once'}));cycle=created.cycle;
  assert.equal((await api(root+`/cycles/${cycle.id}/requests`,{contactId:contact.id,expectedVersion:1},{Cookie:empty.cookie,"Idempotency-Key":randomUUID()})).status,404);
  assert.equal((await api(root+`/cycles/${cycle.id}/requests`,{contactId:contact.id,expectedVersion:1},{...headers,Origin:'https://foreign.invalid',"Idempotency-Key":randomUUID()})).status,403);
  const key=randomUUID(),body={contactId:contact.id,expectedVersion:1,customerNote:'Review the frozen quote.'};const result=await Promise.all([send(`/cycles/${cycle.id}/requests`,body,key),send(`/cycles/${cycle.id}/requests`,body,key)]);assert.deepEqual(result.map(r=>r.status),[201,201]);const receipts=await Promise.all(result.map(data));assert.deepEqual(receipts[0],receipts[1]);requestId=receipts[0].requestId;assert.equal(receipts[0].version,2);assert.equal(receipts[0].queued,true);
  assert.equal(await db.decisionDelivery.count({where:{requestId,kind:'invitation'}}),1);
  assert.equal(await processDecisionMail(worker,transactionalMailer({smtpUrl:'smtp://127.0.0.1:3548',from:'renewrelay@example.test'}),credentials,origin,false,new Date(),wid,false),true);
  const mail=messages.find(m=>m.to===clientEmail&&m.text.includes('/d/'));assert.ok(mail);const match=mail.text.match(/\/d\/([\w-]{43})/);assert.ok(match);token=match[1];
  assert.equal((await db.decisionDelivery.findFirstOrThrow({where:{requestId,kind:'invitation'}})).status,'sent');
  const exchanged=await api('/d/'+token);assert.equal(exchanged.status,303);const location=new URL(exchanged.headers.get('location'));assert.equal(location.pathname,'/decision');csrf=location.hash.slice(1);cookie=exchanged.headers.getSetCookie().find(c=>c.startsWith('renewrelay_decision=')).split(';')[0];
  const html=await api('/decision');assert.equal(html.status,200);assert.match(html.headers.get('content-security-policy'),/'nonce-/);assert.equal((await api('/d')).headers.get('content-security-policy'),"default-src 'none'; frame-ancestors 'none'");
 });
 await t.test("public session terms, email code and response protect CSRF, origin and forwarded sessions",async()=>{
  assert.equal((await publicPost('preview',{},randomUUID(),{'X-CSRF-Token':'wrong'})).status,403);
  assert.equal((await publicPost('preview',{},randomUUID(),{Origin:'https://foreign.invalid'})).status,403);
  await db.workspaceBilling.update({where:{workspaceId:wid},data:{trialEndsAt:new Date(Date.now()-1000)}});assert.equal((await publicPost('preview')).status,403);
  await db.workspaceBilling.update({where:{workspaceId:wid},data:{trialEndsAt:new Date(Date.now()+86400_000)}});
  const terms=await data(await publicPost('preview'));assert.equal(terms.requestId,requestId);assert.equal(terms.amountMinor,0);assert.equal(terms.version,2);assert.ok(!('supplierCostMinor' in terms));assert.ok(!('recipientEmail' in terms));
  assert.equal((await publicPost('respond',{expectedVersion:2,choice:'approve'})).status,403);
  await data(await publicPost('otp/start'));assert.equal((await publicPost('otp/start')).status,429);
  const mail=messages.find(m=>m.to===clientEmail&&/^\d{6}\s*$/.test(m.text));assert.ok(mail);const code=mail.text.trim();
  assert.equal((await publicPost('otp/verify',{code:code==='999999'?'000000':'999999'})).status,403);
  await data(await publicPost('otp/verify',{code}));
  const forwarded=await api('/d/'+token),otherCookie=forwarded.headers.getSetCookie().find(c=>c.startsWith('renewrelay_decision=')).split(';')[0],otherCsrf=new URL(forwarded.headers.get('location')).hash.slice(1);
  assert.equal((await publicPost('otp/verify',{code},randomUUID(),{Cookie:otherCookie,'X-CSRF-Token':otherCsrf})).status,403);
 });
 await t.test("client questions, scoped response detail and staff resolution preserve frozen terms",async()=>{
  const key=randomUUID(),body={expectedVersion:2,choice:'question',question:'Can you explain the service period?'};
  const first=await data(await publicPost('respond',body,key));responseId=first.id;assert.deepEqual(await data(await publicPost('respond',body,key)),first);assert.equal(first.version,2);
  assert.equal((await send(`/cycles/${cycle.id}/requests`,{contactId:contact.id,expectedVersion:2})).status,409);
  const page=await data(await read(`/cycles/${cycle.id}/responses`));assert.equal(page.items.length,1);assert.equal(page.items[0].request.amountMinor,0);assert.equal(page.items[0].resolution,null);
  const detail=await data(await read(`/cycles/${cycle.id}/responses/${responseId}`));assert.equal(detail.id,responseId);assert.equal(detail.question,body.question);
  assert.equal((await api(`/api/v1/workspaces/${ids[1]}/cycles/${cycle.id}/responses/${responseId}`,undefined,headers)).status,404);
  assert.equal((await read(`/cycles/${randomUUID()}/responses/${responseId}`)).status,404);
  const path=`/cycles/${cycle.id}/responses/${responseId}/resolve`;assert.equal((await send(path,{expectedVersion:1,note:'The annual term was explained.'})).status,409);
  const resolution={expectedVersion:2,note:'The annual term was explained.'},resolveKey=randomUUID();assert.equal((await data(await send(path,resolution,resolveKey))).version,3);await data(await send(path,resolution,resolveKey));assert.equal((await send(path,{...resolution,expectedVersion:3})).status,409);
  assert.equal((await data(await read(`/cycles/${cycle.id}/responses/${responseId}`))).resolution.note,resolution.note);
  assert.equal(await db.auditEvent.count({where:{workspaceId:wid,entityId:cycle.id,event:'decision.question_resolved'}}),1);
 });
 await t.test("final instruction replays safely, session receipt metadata remains readable and revisions revoke old access",async()=>{
  const refreshed=await data(await publicPost('preview'));assert.equal(refreshed.version,3);
  const key=randomUUID(),body={expectedVersion:3,choice:'approve'};const result=await Promise.all([publicPost('respond',body,key),publicPost('respond',body,key)]);assert.deepEqual(result.map(r=>r.status),[200,200]);const receipts=await Promise.all(result.map(data));assert.deepEqual(receipts[0],receipts[1]);assert.equal(receipts[0].version,4);
  const terms=await data(await publicPost('preview'));assert.equal(terms.decided,true);assert.equal(terms.amountMinor,0);assert.equal((await api('/d',undefined,{Cookie:cookie})).status,410);
  assert.equal((await api('/api/v1/decisions/preview',{token},{'Idempotency-Key':randomUUID()})).status,410);
  const detail=await data(await read(`/cycles/${cycle.id}`));assert.equal(detail.cycle.state,'ready');assert.equal(detail.cycle.intendedAction,'renew');assert.equal(detail.cycle.closedAt,null);
  await data(await send(`/cycles/${cycle.id}/requests`,{contactId:contact.id,expectedVersion:4}));assert.equal((await publicPost('preview')).status,401);
  const path=`/workspaces/${wid}/renewals/${cycle.id}`;for(const suffix of ['/request','/responses',`/responses/${responseId}/resolve`]){assert.equal((await api(path+suffix)).headers.get('location'),'/login');assert.equal((await api(path+suffix,undefined,headers)).status,200);}
 });
 await t.test("response paging and individual resolution work beyond the first page",async()=>{
  const synthetic=Array.from({length:27},(_,i)=>({id:randomUUID(),workspaceId:wid,requestId,sessionId:randomUUID(),key:randomUUID(),digest:'pagination-fixture',choice:'question',question:`Synthetic pagination question ${i}`,cycleVersion:5,createdAt:new Date(Date.now()-60000+i*1000)}));
  await db.decisionResponse.createMany({data:synthetic});
  const first=await data(await read(`/cycles/${cycle.id}/responses?limit=25`));assert.equal(first.items.length,25);assert.ok(first.nextCursor);assert.ok(!first.items.some(r=>r.id===synthetic[26].id));
  const second=await data(await read(`/cycles/${cycle.id}/responses?limit=25&after=${first.nextCursor}`));assert.equal(second.items.length,4);assert.equal(second.nextCursor,null);assert.equal(new Set([...first.items,...second.items].map(r=>r.id)).size,29);
  const single=await data(await read(`/cycles/${cycle.id}/responses/${synthetic[26].id}`));assert.equal(single.question,synthetic[26].question);
  const current=await data(await read(`/cycles/${cycle.id}`));await data(await send(`/cycles/${cycle.id}/responses/${single.id}/resolve`,{expectedVersion:current.cycle.version,note:'Synthetic pagination resolution.'}));
  const resolved=await data(await read(`/cycles/${cycle.id}/responses/${single.id}`));assert.equal(resolved.resolution.note,'Synthetic pagination resolution.');
 });

}
