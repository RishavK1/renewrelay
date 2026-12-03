import test from 'node:test';
import assert from 'node:assert/strict';
import {publicDecisionSession} from '../apps/web/components/decisions/public-action';
import {decisionStaffActions} from '../apps/web/components/decisions/staff-action';
const wid='10000000-0000-4000-8000-000000000001',cycle='20000000-0000-4000-8000-000000000001',id='30000000-0000-4000-8000-000000000001',other='40000000-0000-4000-8000-000000000001';
const terms={requestId:id,revision:1,issuer:'Agency',service:'Hosting',currency:'INR',amountMinor:0,term:'Annual',respondBy:'2027-01-01',timezone:'Asia/Kolkata',expiryOn:'2027-03-01',noticeBy:null,note:null,version:2,decided:false};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status}),signal=new AbortController().signal;
test('public decision commands retain request scope, CSRF and one response key through lost replies',async t=>{
 let latest={...terms},lost=true,denied=false;const writes:RequestInit[]=[];
 t.mock.method(globalThis,'fetch',async(path:string|URL|Request,init?:RequestInit)=>{
  assert.equal(init?.credentials,'same-origin');assert.equal(new Headers(init?.headers).get('X-CSRF-Token'),'a'.repeat(43));assert.equal(new Headers(init?.headers).get('X-RenewRelay-Identity'),null);
  if(String(path).endsWith('/preview'))return denied?json({error:{code:'workspace_read_only'}},403):json({data:latest});
  if(String(path).endsWith('/respond')){writes.push(init!);latest={...latest,decided:true,version:3};if(lost){lost=false;throw Error('Lost response');}return json({data:{id:other,choice:'approve',version:3}});}
  return json({data:String(path).endsWith('/otp/start')?{sent:true}:{verified:true}});
 });
 const session=publicDecisionSession('a'.repeat(43));assert.equal((await session.read(signal)).status,'success');assert.equal((await session.action({operation:'start-code'},signal)).status,'success');assert.equal((await session.action({operation:'verify-code',code:'123456'},signal)).status,'success');
 const command={operation:'respond' as const,input:{expectedVersion:2,choice:'approve' as const}};
 const first=await session.action(command,signal);assert.equal(first.status==='error'&&first.code,'connection_error');
 const changed=await session.action({...command,input:{...command.input,choice:'cancel'}},signal);assert.equal(changed.status==='error'&&changed.code,'idempotency_conflict');
 denied=true;const inaccessible=await session.action(command,signal);assert.equal(inaccessible.status==='error'&&inaccessible.code,'connection_error');denied=false;
 assert.equal((await session.action(command,signal)).status,'success');assert.equal(writes.length,2);assert.equal(writes[0]?.body,writes[1]?.body);assert.equal(new Headers(writes[0]?.headers).get('Idempotency-Key'),new Headers(writes[1]?.headers).get('Idempotency-Key'));
});
test('public adapter rejects unbound sessions, cross-request reads and wrong response receipts',async t=>{
 let current={...terms},wrong=true;
 t.mock.method(globalThis,'fetch',async(path:string|URL|Request)=>String(path).endsWith('/preview')?json({data:current}):json({data:{id:other,choice:wrong?'cancel':'question',version:2}}));
 const session=publicDecisionSession('b'.repeat(43));assert.equal((await session.action({operation:'start-code'},signal)).status,'error');await session.read(signal);
 const command={operation:'respond' as const,input:{expectedVersion:2,choice:'question' as const,question:'Please explain.'}};
 assert.equal((await session.action(command,signal)).status,'error');wrong=false;assert.equal((await session.action(command,signal)).status,'success');current={...current,requestId:other};const changed=await session.read(signal);assert.equal(changed.status==='error'&&changed.code,'invalid_csrf');
 assert.equal((await publicDecisionSession('').read(signal)).status,'error');
});
test('staff request and resolution adapters preserve exact scoped paths and cycle versions',async t=>{
 const session={user:{id:'one',emailVerified:true,twoFactorEnabled:false},session:{userId:'one'}};let queue:Response[]=[];const writes:{path:string;init:RequestInit}[]=[];
 t.mock.method(globalThis,'fetch',async(path:string|URL|Request,init?:RequestInit)=>{if(init?.method==='POST')writes.push({path:String(path),init});const r=queue.shift();assert.ok(r);return r;});
 const actions=decisionStaffActions('one',wid,cycle,id),input={contactId:other,expectedVersion:2};
 queue=[json(session),json({data:{requestId:id,revision:1,version:2,queued:true}}),json(session)];assert.equal((await actions.issue(input,signal)).status,'error');
 queue=[json(session),json({data:{requestId:id,revision:1,version:3,queued:true}}),json(session)];assert.equal((await actions.issue(input,signal)).status,'success');assert.equal(writes[0]?.path,`/api/v1/workspaces/${wid}/cycles/${cycle}/requests`);assert.equal(new Headers(writes[0]?.init.headers).get('Idempotency-Key'),new Headers(writes[1]?.init.headers).get('Idempotency-Key'));
 const cmd={operation:'resolve-question' as const,responseId:id,input:{expectedVersion:3,note:'Explained the term.'}};
 queue=[json(session),json({data:{responseId:other,resolved:true,version:4}}),json(session)];assert.equal((await actions.resolve(cmd,signal)).status,'error');queue=[json(session),json({data:{responseId:id,resolved:true,version:4}}),json(session)];assert.equal((await actions.resolve(cmd,signal)).status,'success');assert.equal(writes.at(-1)?.path,`/api/v1/workspaces/${wid}/cycles/${cycle}/responses/${id}/resolve`);
});
