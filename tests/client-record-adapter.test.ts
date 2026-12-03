import assert from "node:assert/strict";
import test from "node:test";
import { clientDetailReads, clientRecordAction } from "../apps/web/components/clients/record-action";
import type { ClientRecordCommand } from "../packages/ui/clients/contracts";
const wid = "40000000-0000-4000-8000-000000000001", id = "50000000-0000-4000-8000-000000000001", cid = "60000000-0000-4000-8000-000000000001";
const session = { user: { id: "one", emailVerified: true, twoFactorEnabled: false }, session: { userId: "one" } };
const client = { id, name: "Client", version: 2, archivedAt: null };
const contact = { ...client, id: cid, clientId: id, name: "Contact", email: "contact@example.test" };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const signal = new AbortController().signal;
test("client detail reads validate nested scope, sorted cursors and current identity", async t => {
  let queue: Response[] = [];
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request) => { paths.push(String(path)); const response = queue.shift(); assert.ok(response); return response; });
  const reads = clientDetailReads("one", wid, id);
  queue = [json(session), json({ data: client }), json(session)]; assert.equal((await reads.client(signal)).status, "success");
  assert.equal(paths[1], `/api/v1/workspaces/${wid}/clients/${id}`);
  queue = [json(session), json({ data: { items: [contact], nextCursor: cid } }), json(session)]; assert.equal((await reads.contacts(undefined, signal)).status, "success");
  assert.equal(paths[4], `/api/v1/workspaces/${wid}/clients/${id}/contacts?limit=25`);
  for (const data of [{ items: [{ ...contact, clientId: wid }], nextCursor: null }, { items: [contact, contact], nextCursor: null }, { items: [contact], nextCursor: wid }]) {
    queue = [json(session), json({ data }), json(session)]; assert.equal((await reads.contacts(undefined, signal)).status, "error");
  }
  queue = [json(session), json({ data: { ...client, id: wid } }), json(session)]; assert.equal((await reads.client(signal)).status, "error");
  queue = [json(session), json({ data: client }), json(null)]; const lost = await reads.client(signal); assert.equal(lost.status, "error"); assert.ok(!JSON.stringify(lost).includes(client.name));
});
test("record mutations bind operation, identity, versions and nested paths", async t => {
  let queue: Response[] = [];
  const calls: { path: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request, init?: RequestInit) => { calls.push({ path: String(path), init }); const response = queue.shift(); assert.ok(response); return response; });
  const commands: [ClientRecordCommand, unknown, string, string][] = [
    [{ operation: "client.update", clientId: id, input: { name: "Client", expectedVersion: 1 } }, client, "PATCH", ""],
    [{ operation: "contact.create", clientId: id, input: { name: "Contact", email: "CONTACT@example.test" } }, contact, "POST", "/contacts"],
    [{ operation: "contact.update", clientId: id, contactId: cid, input: { name: "Contact", email: contact.email, expectedVersion: 1 } }, contact, "PATCH", `/contacts/${cid}`],
    [{ operation: "contact.archive", clientId: id, contactId: cid, input: { expectedVersion: 1 } }, { ...contact, archivedAt: new Date().toISOString() }, "POST", `/contacts/${cid}/archive`],
    [{ operation: "client.archive", clientId: id, input: { expectedVersion: 1 } }, { ...client, archivedAt: new Date().toISOString() }, "POST", "/archive"],
  ];
  for (const [command, record, method, suffix] of commands) {
    queue = [json(session), json({ data: record }), json(session)];
    assert.equal((await clientRecordAction("one", wid)(command, signal)).status, "success");
    const write = calls.at(-2)!; assert.equal(write.path, `/api/v1/workspaces/${wid}/clients/${id}${suffix}`); assert.equal(write.init?.method, method); assert.equal(new Headers(write.init?.headers).get("X-RenewRelay-Identity"), "one");
  }
});
test("lost mutation responses retain same command and key across denials and malformed successes", async t => {
  let queue: (Response | Error)[] = [];
  const writes: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (_path: string | URL | Request, init?: RequestInit) => { if (init?.method === "PATCH") writes.push(init); const response = queue.shift(); assert.ok(response); if (response instanceof Error) throw response; return response; });
  const action = clientRecordAction("one", wid), command: ClientRecordCommand = { operation: "contact.update", clientId: id, contactId: cid, input: { name: "Contact", email: contact.email, expectedVersion: 1 } };
  queue = [json(session), new Error("Lost")]; assert.equal((await action(command, signal)).status, "error");
  const changed = await action({ ...command, input: { ...command.input, email: "different@example.test" } }, signal); assert.equal(changed.status === "error" && changed.code, "idempotency_conflict");
  queue = [json(session), json({ error: { code: "stale_version" } }, 409), json(session)]; const stale = await action(command, signal); assert.equal(stale.status === "error" && stale.code, "connection_error");
  queue = [json(session), json({ data: { ...contact, clientId: wid } }), json(session)]; assert.equal((await action(command, signal)).status, "error");
  queue = [json(session), json({ data: contact }), json(session)]; assert.equal((await action(command, signal)).status, "success");
  assert.equal(new Set(writes.map(write => new Headers(write.headers).get("Idempotency-Key"))).size, 1); assert.equal(new Set(writes.map(write => write.body)).size, 1);
});
test("definite archive blockers permit a fresh command; invalid input never reaches fetch", async t => {
  let queue: Response[] = [], count = 0;
  t.mock.method(globalThis, "fetch", async () => { count++; const response = queue.shift(); assert.ok(response); return response; });
  const action = clientRecordAction("one", wid), command: ClientRecordCommand = { operation: "client.archive", clientId: id, input: { expectedVersion: 1 } };
  assert.equal((await action({ ...command, input: { expectedVersion: 0 } }, signal)).status, "error"); assert.equal(count, 0);
  queue = [json(session), json({ error: { code: "client_has_renewals", message: "private internals" } }, 409), json(session)]; const blocked = await action(command, signal); assert.equal(blocked.status === "error" && blocked.code, "client_has_renewals"); assert.ok(!JSON.stringify(blocked).includes("private internals"));
  queue = [json(session), json({ data: { ...client, archivedAt: new Date().toISOString() } }), json(session)]; assert.equal((await action(command, signal)).status, "success");
});
