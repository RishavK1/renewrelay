import test from 'node:test';import assert from 'node:assert/strict';
import {trackingActions,resendAction} from '../apps/web/components/tracking/tracking-action';
const wid='10000000-0000-4000-8000-000000000001',cycle='20000000-0000-4000-8000-000000000001',requestId='30000000-0000-4000-8000-000000000001',id='40000000-0000-4000-8000-000000000001';
const session={user:{id:'one',emailVerified:true,twoFactorEnabled:false},session:{userId:'one'}},signal=new AbortController().signal,json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
const summary={requestId,cycleId:cycle,revision:2,recipientEmail:'synthetic@example.test',service:'Hosting',currency:'INR',amountMinor:0,term:'Annual',respondBy:'2027-01-01',timezone:'Asia/Kolkata',customerNote:null,createdAt:'2026-12-02T10:00:00.000Z',deadlineAt:'2027-01-01T18:30:00.000Z',cycleVersion:4,canResend:true,unavailableReason:null};
test('tracking reads enforce identity, request scope, related cycle association and bounded cursor pages',async t=>{
 let queue:Response[]=[];const paths:string[]=[];t.mock.method(globalThis,'fetch',async(path:string|URL|Request)=>{paths.push(String(path));const result=queue.shift();assert.ok(result);return result;});const reads=trackingActions('one',wid);
 queue=[json(session),json({data:summary}),json(session)];assert.equal((await reads.request(cycle,requestId,signal)).status,'success');assert.equal(paths[1],`/api/v1/workspaces/${wid}/cycles/${cycle}/requests/${requestId}`);
 for(const bad of [{...summary,requestId:id},{...summary,cycleId:id},{...summary,canResend:false}]){queue=[json(session),json({data:bad}),json(session)];assert.equal((await reads.request(cycle,requestId,signal)).status,'error');}
 queue=[json(session),json({data:{items:[],nextCursor:id}}),json(session)];assert.equal((await reads.deliveries(undefined,signal)).status,'error');
 queue=[json(session),json({data:{items:[{id,entityId:cycle,event:'cycle.blocked',createdAt:summary.createdAt,renewal:{cycleId:id,service:'Hosting',clientName:'Client'}}],nextCursor:null}}),json(session)];assert.equal((await reads.alerts(undefined,signal)).status,'error');
 queue=[json(session),json({data:summary}),json(null)];assert.equal((await reads.request(cycle,requestId,signal)).status,'error');
});
test('resend keeps one key and exact body through lost acknowledgements and later denials',async t=>{
 let queue:(Response|Error)[]=[];const writes:{path:string;init:RequestInit}[]=[];t.mock.method(globalThis,'fetch',async(path:string|URL|Request,init?:RequestInit)=>{if(init?.method==='POST')writes.push({path:String(path),init});const result=queue.shift();assert.ok(result);if(result instanceof Error)throw result;return result;});
 const action=resendAction('one',wid,cycle,requestId,2),input={expectedVersion:4};queue=[json(session),new Error('lost')];assert.equal((await action(input,signal)).status,'error');const changed=await action({expectedVersion:5},signal);assert.equal(changed.status==='error'&&changed.code,'idempotency_conflict');
 queue=[json(session),json({error:{code:'workspace_read_only'}},403),json(session)];const denied=await action(input,signal);assert.equal(denied.status==='error'&&denied.code,'connection_error');
 for(const bad of [{requestId:id,revision:2,version:5,queued:true},{requestId,revision:3,version:5,queued:true},{requestId,revision:2,version:4,queued:true},{requestId,revision:2,version:5,queued:false}]){queue=[json(session),json({data:bad}),json(session)];assert.equal((await action(input,signal)).status,'error');}
 queue=[json(session),json({data:{requestId,revision:2,version:5,queued:true}}),json(session)];assert.deepEqual(await action(input,signal),{status:'success',version:5});assert.ok(writes.every(w=>w.path===`/api/v1/workspaces/${wid}/cycles/${cycle}/requests/${requestId}/resend`));assert.equal(new Set(writes.map(w=>w.init.body)).size,1);assert.equal(new Set(writes.map(w=>new Headers(w.init.headers).get('Idempotency-Key'))).size,1);
});
