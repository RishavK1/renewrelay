import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { addDays, localToday } from "../packages/domain/renewal-dates.ts";
export async function renewalWiringScenarios(t, { api, db, member, owner, empty, ids }) {
  const root = `/api/v1/workspaces/${ids[0]}`;
  const headers = { Cookie: member.cookie, "X-RenewRelay-Identity": member.id };
  const read = path => api(root + path, undefined, headers);
  const send = (path, input, method = "POST", key = randomUUID(), extra = {}) => api(root + path, input, { ...headers, "Idempotency-Key": key, ...extra }, method);
  const data = async response => { const json = await response.json(); assert.ok(response.ok, JSON.stringify(json)); return json.data; };
  let client, created, draft;
  const today = localToday("Asia/Kolkata");
  const input = () => ({ clientId: client.id, operatorId: member.id, service: "Wiring hosting", provider: "Wiring provider", expiryOn: addDays(today, 90), noticeBy: addDays(today, 60), respondBy: addDays(today, 30), payer: "agency", rebillable: true, autoRenew: false, currency: "INR", supplierCostMinor: null, clientQuoteMinor: 0, term: "Annual", recurrence: "yearly", mode: "activate" });
  await t.test("assignee directory permits narrow staff reads without opening team management", async () => {
    assert.equal((await read("/members")).status, 403);
    const operators = await data(await read("/operators?limit=1")); assert.equal(operators.items.length, 1); assert.ok(operators.nextCursor);
    assert.deepEqual(Object.keys(operators.items[0]).sort(), ["label", "userId"]);
    const next = await data(await read("/operators?limit=1&after=" + operators.nextCursor)); assert.equal(next.items.length, 1); assert.equal(next.nextCursor, null);
    assert.notEqual(operators.items[0].userId, next.items[0].userId);
    assert.equal((await api(root + "/operators", undefined, { Cookie: empty.cookie })).status, 404);
    assert.equal((await api(root + "/operators", undefined, { ...headers, "X-RenewRelay-Identity": owner.id })).status, 401);
    assert.equal((await read("/operators?limit=0")).status, 400);
    assert.equal((await read("/operators?limit=1&limit=2")).status, 400);
  });
  await t.test("renewal creation is tenant-scoped and one item/cycle is replayed for one command", async () => {
    client = await data(await send("/clients", { name: "Renewal wiring customer" }));
    const body = input(), key = randomUUID();
    assert.equal((await send("/items", body, "POST", randomUUID(), { Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await send("/items", { ...body, noticeBy: addDays(today, 91) })).status, 400);
    assert.equal((await send("/items", { ...body, operatorId: empty.id })).status, 409);
    assert.equal((await api(`/api/v1/workspaces/${ids[1]}/items`, body, { ...headers, "Idempotency-Key": randomUUID() })).status, 404);
    const results = await Promise.all([send("/items", body, "POST", key), send("/items", body, "POST", key)]);
    assert.deepEqual(results.map(r => r.status), [201, 201]);
    const rows = await Promise.all(results.map(data)); assert.deepEqual(rows[0], rows[1]); created = rows[0];
    assert.equal(created.item.clientId, client.id); assert.equal(created.cycle.state, "open"); assert.equal(created.cycle.clientQuoteMinor, 0); assert.equal(created.cycle.supplierCostMinor, null);
    assert.equal(await db.renewalItem.count({ where: { workspaceId: ids[0], service: body.service } }), 1);
    assert.equal(await db.auditEvent.count({ where: { workspaceId: ids[0], event: "item.created", entityId: created.item.id } }), 1);
    assert.equal((await send("/items", { ...body, service: "Different" }, "POST", key)).status, 409);
    draft = await data(await send("/items", { ...body, service: "Draft wiring fixture", mode: "draft" })); assert.equal(draft.cycle.state, "draft");
    assert.equal((await api(`/workspaces/${ids[0]}/renewals`)).headers.get("location"), "/login");
    for (const suffix of ["", "/new", "/" + created.cycle.id, "/" + created.cycle.id + "/edit"]) assert.equal((await api(`/workspaces/${ids[0]}/renewals${suffix}`, undefined, headers)).status, 200);
  });
  await t.test("renewal queue filters and opaque pagination retain labels and guarded details", async () => {
    const filter = `/cycles?clientId=${client.id}&limit=1`;
    const first = await data(await read(filter)); assert.equal(first.items.length, 1); assert.ok(first.nextCursor);
    assert.equal(first.items[0].closedAt, null); assert.equal(first.items[0].clientName, client.name); assert.equal(first.items[0].operatorLabel, member.email); assert.ok(!("supplierCostMinor" in first.items[0]));
    const next = await data(await read(filter + "&after=" + first.nextCursor)); assert.equal(next.items.length, 1); assert.notEqual(next.items[0].id, first.items[0].id); assert.equal(next.nextCursor, null);
    for (const query of ["status=draft", "provider=wIrInG%20pRoViDeR", "operatorId=" + member.id, "from=" + addDays(today, 29) + "&through=" + addDays(today, 31)]) { const rows = await data(await read(`/cycles?clientId=${client.id}&${query}`)); assert.ok(rows.items.length); }
    assert.equal((await read("/cycles?from=" + addDays(today, 2) + "&through=" + today)).status, 400);
    assert.equal((await read("/cycles?after=bad_cursor")).status, 400);
    const closed = await data(await send("/items", { ...input(), service: "Closed wiring fixture", mode: "draft" }));
    await data(await send(`/cycles/${closed.cycle.id}/withdraw`, { expectedVersion: 1, reason: "Synthetic closed-list projection regression" }));
    const closedPage = await data(await read(`/cycles?itemId=${closed.item.id}`)); assert.equal(typeof closedPage.items[0].closedAt, "string"); assert.ok(!Number.isNaN(Date.parse(closedPage.items[0].closedAt)));
    const detail = await data(await read("/cycles/" + created.cycle.id)); assert.equal(detail.item.id, created.item.id); assert.equal(detail.clientName, client.name); assert.ok(detail.allowedActions.includes("revise"));
    assert.equal((await api(`/api/v1/workspaces/${ids[1]}/cycles/${created.cycle.id}`, undefined, headers)).status, 404);
  });
  await t.test("revision keeps versions separate, enforces provider agreement and revokes old decision access", async () => {
    const recipient = await data(await send(`/clients/${client.id}/contacts`, { name: "Synthetic renewal recipient", email: "wiring-recipient@example.test" }));
    const issued = await data(await send(`/cycles/${created.cycle.id}/requests`, { contactId: recipient.id, expectedVersion: 1 }));
    const body = input(); const { clientId: _client, operatorId: _operator, recurrence: _recurrence, mode: _mode, ...terms } = body;
    const update = { ...terms, service: "Updated wiring hosting", noticeBy: addDays(today, 65), expectedVersion: 2 };
    assert.equal((await send(`/cycles/${created.cycle.id}`, update, "PATCH")).status, 422);
    assert.ok(await db.decisionLink.count({ where: { requestId: issued.requestId, revokedAt: null } }) > 0);
    const key = randomUUID(), revised = await data(await send(`/cycles/${created.cycle.id}`, { ...update, providerAgreement: "Provider confirmed the extended notice date locally." }, "PATCH", key));
    assert.equal(revised.version, 3); assert.equal(revised.state, "open"); assert.equal(revised.intendedAction, null);
    assert.deepEqual(await data(await send(`/cycles/${created.cycle.id}`, { ...update, providerAgreement: "Provider confirmed the extended notice date locally." }, "PATCH", key)), revised);
    assert.equal(await db.decisionLink.count({ where: { requestId: issued.requestId, revokedAt: null } }), 0);
    assert.equal(await db.decisionDelivery.count({ where: { requestId: issued.requestId, status: { in: ["pending", "leased"] } } }), 0);
    assert.equal((await send(`/cycles/${created.cycle.id}`, { ...update, providerAgreement: "Agreement" }, "PATCH")).status, 409);
    const current = await data(await read(`/cycles/${created.cycle.id}`)); assert.equal(current.item.version, 2); assert.equal(current.cycle.version, 3);
    await db.workspaceBilling.update({ where: { workspaceId: ids[0] }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
    assert.equal((await read(`/cycles/${created.cycle.id}`)).status, 200); assert.deepEqual((await data(await read(`/cycles/${created.cycle.id}`))).allowedActions, []);
    assert.equal((await send("/items", input())).status, 403); assert.equal((await send(`/cycles/${created.cycle.id}`, { ...update, expectedVersion: 3, providerAgreement: "Agreement" }, "PATCH")).status, 403);
    await db.workspaceBilling.update({ where: { workspaceId: ids[0] }, data: { trialEndsAt: new Date(Date.now() + 86400_000) } });
    const editedDraft = await data(await send(`/cycles/${draft.cycle.id}`, { ...terms, service: "Updated draft", expectedVersion: 1 }, "PATCH")); assert.equal(editedDraft.state, "draft");
  });
  await t.test("draft activation is scoped, versioned, idempotent and marks overdue tracking without external effects", async () => {
    const active = await data(await send("/items", { ...input(), service:"Activation fixture", mode:"draft" }));
    const path=`/cycles/${active.cycle.id}/activate`,command={expectedVersion:1};
    assert.equal((await api(`/workspaces/${ids[0]}/renewals/${active.cycle.id}/activate`)).headers.get("location"),"/login");
    assert.equal((await api(`/workspaces/${ids[0]}/renewals/${active.cycle.id}/activate`,undefined,headers)).status,200);
    assert.equal((await send(path,command,"POST",randomUUID(),{Origin:"https://foreign.invalid"})).status,403);
    assert.equal((await send(path,command,"POST",randomUUID(),{"X-RenewRelay-Identity":owner.id})).status,401);
    assert.equal((await api(root+path,command,{Cookie:empty.cookie,"Idempotency-Key":randomUUID()})).status,404);
    assert.equal((await api(`/api/v1/workspaces/${ids[1]}`+path,command,{...headers,"Idempotency-Key":randomUUID()})).status,404);
    assert.equal((await send(path,{expectedVersion:0})).status,400);
    await db.workspaceBilling.update({where:{workspaceId:ids[0]},data:{trialEndsAt:new Date(Date.now()-1000)}});
    assert.equal((await send(path,command)).status,403);
    await db.workspaceBilling.update({where:{workspaceId:ids[0]},data:{trialEndsAt:new Date(Date.now()+86400_000)}});
    const key=randomUUID(),responses=await Promise.all([send(path,command,"POST",key),send(path,command,"POST",key)]);
    assert.deepEqual(responses.map(r=>r.status),[200,200]);const results=await Promise.all(responses.map(data));assert.deepEqual(results[0],results[1]);
    assert.equal(results[0].state,"open");assert.equal(results[0].version,2);assert.equal(results[0].nextActionOn,active.cycle.nextActionOn);assert.equal(results[0].overdue,false);
    const loaded=await data(await read(`/cycles/${active.cycle.id}`));assert.equal(loaded.cycle.state,"open");assert.equal(loaded.item.version,1);assert.ok(!loaded.allowedActions.includes("activate"));
    assert.equal((await send(path,command)).status,409);assert.equal((await send(path,{expectedVersion:2})).status,422);
    assert.equal(await db.auditEvent.count({where:{workspaceId:ids[0],entityId:active.cycle.id,event:"cycle.activated"}}),1);
    const overdue=await data(await send("/items",{...input(),service:"Overdue activation fixture",mode:"draft",expiryOn:addDays(today,-1),noticeBy:null,respondBy:null}));
    const result=await data(await send(`/cycles/${overdue.cycle.id}/activate`,{expectedVersion:1}));assert.equal(result.overdue,true);assert.equal(result.state,"open");
    assert.equal(await db.auditEvent.count({where:{workspaceId:ids[0],entityId:overdue.cycle.id,event:"cycle.activated_overdue"}}),1);
    assert.equal(await db.decisionRequest.count({where:{workspaceId:ids[0],cycleId:{in:[active.cycle.id,overdue.cycle.id]}}}),0);
    const openRows=await data(await read(`/cycles?status=open&itemId=${active.item.id}`));assert.equal(openRows.items[0].id,active.cycle.id);
  });
  await t.test("staff lifecycle preserves versions, one successor and separate invoice tracking", async () => {
    const initial = await data(await send("/items", { ...input(), service: "Lifecycle HTTP fixture" }));
    const id = initial.cycle.id, path = `/cycles/${id}`;
    const assigned = await data(await send(`/items/${initial.item.id}`, { expectedVersion: 1, operatorId: owner.id, recurrence: "monthly" }, "PATCH"));
    assert.equal(assigned.version, 2); assert.equal(assigned.operatorId, owner.id);
    let detail = await data(await read(path)); assert.equal(detail.cycle.version, 2); assert.equal(detail.cycle.operatorId, owner.id);
    assert.equal((await send(path + "/record-offline", { expectedVersion: 1, action: "renew", source: "Email", instructedOn: today, reason: "Confirmed renewal" })).status, 409);
    const ready = await data(await send(path + "/record-offline", { expectedVersion: 2, action: "renew", source: "Email", instructedOn: today, reason: "Confirmed renewal" }));
    assert.equal(ready.state, "ready"); assert.equal(ready.intendedAction, "renew");
    const blocked = await data(await send(path + "/blocker", { expectedVersion: 3, blocked: true, reason: "Provider confirmation pending" }, "PATCH")); assert.equal(blocked.blockedReason, "Provider confirmation pending");
    const outcome = { expectedVersion: 4, outcome: "renewed", performedOn: today, providerReference: "SYNTHETIC-1", next: { expiryOn: addDays(today, 120), noticeBy: addDays(today, 100), respondBy: addDays(today, 95) } };
    assert.equal((await send(path + "/complete", outcome)).status, 422);
    const cleared = await data(await send(path + "/blocker", { expectedVersion: 4, blocked: false, reason: "Provider replied" }, "PATCH")); assert.equal(cleared.blockedReason, null);
    assert.equal((await send(path + "/complete", { ...outcome, expectedVersion: 5, performedOn: addDays(today, 1) })).status, 422);
    const key = randomUUID(), body = { ...outcome, expectedVersion: 5 };
    const responses = await Promise.all([send(path + "/complete", body, "POST", key), send(path + "/complete", body, "POST", key)]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]); const receipts = await Promise.all(responses.map(data)); assert.deepEqual(receipts[0], receipts[1]);
    const completed = receipts[0]; assert.equal(completed.cycle.state, "renewed"); assert.equal(completed.cycle.version, 6); assert.equal(completed.cycle.billingStatus, "to_invoice");
    assert.equal(completed.successor.state, "open"); assert.equal(completed.successor.operatorId, owner.id); assert.equal(completed.successor.itemId, initial.item.id);
    assert.equal(await db.renewalCycle.count({ where: { workspaceId: ids[0], itemId: initial.item.id } }), 2);
    assert.equal(await db.auditEvent.count({ where: { workspaceId: ids[0], entityId: id, event: "cycle.renewed" } }), 1);
    const invoice = await data(await send(path + "/billing", { expectedVersion: 6, status: "invoiced", invoiceReference: "SYNTHETIC-INV-1" }, "PATCH")); assert.equal(invoice.billingStatus, "invoiced");
    const reset = await data(await send(path + "/billing", { expectedVersion: 7, status: "to_invoice" }, "PATCH")); assert.equal(reset.invoiceReference, null);
    let events = await data(await read(path + "/history?limit=2")), all = [...events.items];
    while (events.nextCursor) { events = await data(await read(path + "/history?limit=2&after=" + events.nextCursor)); all.push(...events.items); }
    assert.equal(new Set(all.map(e => e.id)).size, all.length); assert.ok(all.some(e => e.event === "cycle.offline_instruction")); assert.ok(all.some(e => e.event === "cycle.billing_changed"));
    assert.equal((await read(path + "/history?after=" + initial.item.id)).status, 400);
    const archive = await data(await send(`/items/${initial.item.id}/archive`, { expectedVersion: 2, abandonReason: "Stop tracking the successor" })); assert.ok(archive.archivedAt);
    detail = await data(await read(`/cycles/${completed.successor.id}`)); assert.equal(detail.cycle.state, "withdrawn"); assert.ok(detail.item.archivedAt);
  });
  await t.test("waiver cancellation, withdrawal and archive respect access and do not send mail", async () => {
    const initial = await data(await send("/items", { ...input(), recurrence: "once", service: "Waiver HTTP fixture" })); const path = `/cycles/${initial.cycle.id}`;
    async function seedReminders(cycleId) {
      const rows=["pending","leased","sent"].map(status=>({id:randomUUID(),workspaceId:ids[0],cycleId,recipientId:member.id,recipient:member.email,kind:"deadline",dedupeKey:randomUUID(),status,runAt:new Date(Date.now()+86400_000),expiresAt:new Date(Date.now()+172800_000),messageCiphertext:"synthetic-encrypted-fixture",...(status==="leased"?{leaseToken:randomUUID(),leaseUntil:new Date(Date.now()+60000)}:{})}));
      await db.internalNotification.createMany({data:rows});return rows;
    }
    async function assertCanceled(rows) {
      for(const row of rows){const saved=await db.internalNotification.findUniqueOrThrow({where:{id:row.id}});assert.equal(saved.status,row.status==="sent"?"sent":"canceled");if(row.status!=="sent"){assert.equal(saved.messageCiphertext,null);assert.equal(saved.leaseToken,null);assert.equal(saved.leaseUntil,null);}}
    }
    const completionReminders=await seedReminders(initial.cycle.id);
    const commands = [["/ready", { expectedVersion: 1, action: "cancel", reason: "Approval not required under contract" }, "POST"], ["/withdraw", { expectedVersion: 1, reason: "Stop tracking" }, "POST"], ["/blocker", { expectedVersion: 1, blocked: true, reason: "Pending" }, "PATCH"]];
    for (const [suffix, body, method] of commands) {
      assert.equal((await api(root + path + suffix, body, { "Idempotency-Key": randomUUID() }, method)).status, 401);
      assert.equal((await send(path + suffix, body, method, randomUUID(), { Origin: "https://foreign.invalid" })).status, 403);
      assert.equal((await api(`/api/v1/workspaces/${ids[1]}${path}${suffix}`, body, { ...headers, "Idempotency-Key": randomUUID() }, method)).status, 404);
    }
    await db.workspaceBilling.update({ where: { workspaceId: ids[0] }, data: { trialEndsAt: new Date(Date.now() - 1000) } });
    assert.equal((await send(path + "/ready", commands[0][1])).status, 403);
    await db.workspaceBilling.update({ where: { workspaceId: ids[0] }, data: { trialEndsAt: new Date(Date.now() + 86400_000) } });
    const ready = await data(await send(path + "/ready", commands[0][1])); assert.equal(ready.intendedAction, "cancel");
    assert.equal((await send(path + "/complete", { expectedVersion: 2, outcome: "renewed", performedOn: today, note: "Wrong outcome" })).status, 422);
    assert.equal((await db.internalNotification.findUniqueOrThrow({where:{id:completionReminders[0].id}})).status,"pending");
    const completed = await data(await send(path + "/complete", { expectedVersion: 2, outcome: "cancelled", performedOn: today, note: "Provider cancellation confirmed" })); assert.equal(completed.successor, null);
    await assertCanceled(completionReminders);
    const historicalReminders=await seedReminders(initial.cycle.id);
    await data(await send(`/items/${initial.item.id}/archive`,{expectedVersion:1}));await assertCanceled(historicalReminders);
    assert.equal((await send(path + "/withdraw", { expectedVersion: 3, reason: "Already closed" })).status, 422);
    const draft = await data(await send("/items", { ...input(), mode: "draft", service: "Withdrawal HTTP fixture" }));
    const withdrawalReminders=await seedReminders(draft.cycle.id);
    const key = randomUUID(), body = { expectedVersion: 1, reason: "Duplicate tracking" };
    const first = await data(await send(`/cycles/${draft.cycle.id}/withdraw`, body, "POST", key)); assert.equal(first.state, "withdrawn"); assert.deepEqual(await data(await send(`/cycles/${draft.cycle.id}/withdraw`, body, "POST", key)), first);
    await assertCanceled(withdrawalReminders);
    assert.equal(await db.auditEvent.count({ where: { workspaceId: ids[0], entityId: draft.cycle.id, event: "cycle.withdrawn" } }), 1);
    const archived = await data(await send(`/items/${draft.item.id}/archive`, { expectedVersion: 1 })); assert.ok(archived.archivedAt);
    assert.equal(await db.decisionRequest.count({ where: { workspaceId: ids[0], cycleId: { in: [initial.cycle.id, draft.cycle.id] } } }), 0);
    for (const mode of ["assignment", "record-offline", "ready", "blocker", "clear-blocker", "follow-through", "billing", "withdraw", "archive", "history"]) assert.equal((await api(`/workspaces/${ids[0]}/renewals/${initial.cycle.id}/${mode}`, undefined, headers)).status, 200);
  });

  await t.test("closed cycle corrections preserve provider outcome and guard successor notice/request changes",async()=>{
    const created=await data(await send('/items',{...input(),service:'Correction wiring fixture'}));const root=`/cycles/${created.cycle.id}`;
    await data(await send(root+'/record-offline',{expectedVersion:1,action:'renew',source:'Synthetic email',instructedOn:today,reason:'Client confirmed'}));
    const completed=await data(await send(root+'/complete',{expectedVersion:2,outcome:'renewed',performedOn:today,note:'Synthetic provider confirmation',next:{expiryOn:addDays(today,180),noticeBy:addDays(today,150),respondBy:addDays(today,120)}}));
    const next=completed.successor;const details=await data(await read('/cycles/'+next.id));assert.equal(details.hasOutstandingRequests,false);
    const correction={expectedVersion:3,correction:'Synthetic closed-record clarification',successor:{id:next.id,expectedVersion:1,confirm:true,dates:{expiryOn:addDays(today,181),noticeBy:addDays(today,151),respondBy:addDays(today,120)}}};
    assert.equal((await send(root+'/correct',correction)).status,422);const key=randomUUID();const result=await data(await send(root+'/correct',{...correction,successor:{...correction.successor,providerAgreement:'Provider confirmed adjusted notice'}},'POST',key));assert.equal(result.state,'renewed');assert.equal(result.performedOn,today);assert.equal(result.version,4);
    const receipt=await data(await send(root+'/correct',{...correction,successor:{...correction.successor,providerAgreement:'Provider confirmed adjusted notice'}},'POST',key));assert.deepEqual(receipt,result);assert.equal((await data(await read('/cycles/'+next.id))).cycle.version,2);
    assert.equal((await api(`/workspaces/${ids[0]}/renewals/${created.cycle.id}/correct`,undefined,headers)).status,200);
  });

}
