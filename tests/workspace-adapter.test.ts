import assert from "node:assert/strict";
import test from "node:test";
import { workspaceAction } from "../apps/web/components/workspace/workspace-action";
const id = "40000000-0000-4000-8000-000000000001";
const other = "40000000-0000-4000-8000-000000000002";
const row = { id, name: "Synthetic agency", timezone: "Asia/Kolkata", role: "member", version: 1 };
const session = { user: { id: "account-one", emailVerified: true, twoFactorEnabled: false }, session: { userId: "account-one" } };
const json = (value: unknown, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers });

test("workspace reads require identity continuity and validated projections/cursors", async t => {
  let responses: Response[] = [];
  const calls: { path: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request, init?: RequestInit) => { calls.push({ path: String(path), init }); const response = responses.shift(); assert.ok(response); return response; });
  const action = workspaceAction("account-one"), signal = new AbortController().signal;
  responses = [json(session), json({ data: { items: [row], nextCursor: id } }), json(session)];
  const result = await action({ operation: "list", limit: 25 }, signal);
  assert.equal(result.status, "success");
  assert.equal(calls[1]?.path, "/api/v1/workspaces?limit=25");
  assert.deepEqual(calls[1]?.init?.headers, { "X-RenewRelay-Identity": "account-one" });
  assert.equal(calls[1]?.init?.credentials, "same-origin"); assert.equal(calls[1]?.init?.cache, "no-store");
  responses = [json(session), json({ data: row }), json(null)];
  const changed = await action({ operation: "open", workspaceId: id }, signal);
  assert.equal(changed.status === "error" && changed.code, "unauthenticated");
  assert.ok(!JSON.stringify(changed).includes(row.name));
  responses = [json({ ...session, user: { ...session.user, id: "account-two" }, session: { userId: "account-two" } })];
  assert.equal((await action({ operation: "list", limit: 25 }, signal)).status, "error");
  const before = calls.length;
  assert.equal((await action({ operation: "open", workspaceId: "not-a-uuid" }, signal)).status, "error");
  assert.equal((await action({ operation: "list", limit: 101 }, signal)).status, "error"); assert.equal(calls.length, before);
  for (const data of [{ items: [row, row], nextCursor: null }, { items: [row], nextCursor: other }, { items: [{ ...row, role: "superadmin" }], nextCursor: null }]) {
    responses = [json(session), json({ data }), json(session)];
    assert.equal((await action({ operation: "list", limit: 25 }, signal)).status, "error");
  }
  responses = [json(session), json({ data: { ...row, id: other } }), json(session)];
  assert.equal((await action({ operation: "open", workspaceId: id }, signal)).status, "error");
  responses = [json(session), json({ error: { code: "mfa_required", message: "private" } }, 403), json(session)];
  const mfa = await action({ operation: "list", limit: 25 }, signal);
  assert.equal(mfa.status === "error" && mfa.code, "mfa_required"); assert.ok(!JSON.stringify(mfa).includes("private"));
  responses = [json(session), json({ error: { code: "toString" } }, 500), json(session)];
  assert.equal((await action({ operation: "list", limit: 25 }, signal)).status, "error");
  responses = [json(session), json({}, 429, { "Retry-After": "19" }), json(session)];
  const limited = await action({ operation: "list", limit: 25 }, signal);
  assert.equal(limited.status === "error" && limited.retryAfterSeconds, 19);
});
