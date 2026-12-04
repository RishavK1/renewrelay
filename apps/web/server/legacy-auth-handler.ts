import { setTimeout as wait } from "node:timers/promises";
import { hashPassword } from "@renewrelay/domain/passwords";
import { randomUUID } from "node:crypto";
import { runtime } from "@server/runtime";
import { readJsonText } from "@server/http";
import { limitRequest } from "@server/rate-limits";
import { DomainError } from "@renewrelay/domain/errors";
import { consumeRate } from "@renewrelay/domain/rate-limits";
import { z } from "zod";

const readPaths = new Set(["/api/auth/get-session", "/api/auth/verify-email"]);
const writePaths = new Set([
  "/api/auth/sign-up/email", "/api/auth/sign-in/email", "/api/auth/sign-out",
  "/api/auth/send-verification-email", "/api/auth/request-password-reset", "/api/auth/reset-password",
]);

export async function legacyFixtureHandler(request: Request) {
  const started = performance.now();
  try {
    const path = new URL(request.url).pathname;
    const resetLink = /^\/api\/auth\/reset-password\/[A-Za-z0-9_-]{16,128}$/.test(path);
    if (request.method === "GET" ? !readPaths.has(path) && !resetLink : !writePaths.has(path)) {
      throw new DomainError(404, "not_found", "The requested resource was not found.");
    }
    // Session reads back every protected-screen check; keep them out of the
    // sensitive login/verification budget without relaxing those write limits.
    await limitRequest(request, path === "/api/auth/get-session" ? "session" : "auth");
    let body: string | undefined;
    if (request.method === "POST") {
      if (request.headers.get("origin") !== runtime().origin) throw new DomainError(403, "invalid_origin", "Use the configured origin.");
      body = await readJsonText(request);
      let input;
      try { input = JSON.parse(body); } catch { throw new DomainError(400, "invalid_json", "Send a JSON object."); }
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new DomainError(400, "invalid_request", "Send a JSON object.");
      if (["/api/auth/sign-up/email", "/api/auth/send-verification-email"].includes(path) && z.email().safeParse(input.email).success) {
        // Shared across IPs/replicas and checked before account lookup. The DB key
        // is HMAC'd; unknown and verified addresses receive the same limit.
        await consumeRate(runtime().db, runtime().decisionSecret,
          `identity-verification/${String(input.email).toLowerCase()}`, 3, 600_000);
      }
      if (path === "/api/auth/request-password-reset" && z.email().safeParse(input.email).success) {
        await consumeRate(runtime().db, runtime().decisionSecret,
          `identity-reset/${String(input.email).toLowerCase()}`, 3, 600_000);
      }
      if (path === "/api/auth/sign-out") {
        const expected=request.headers.get("X-RenewRelay-Identity");
        if(expected){const bound=await runtime().auth.api.getSession({headers:request.headers,query:{disableCookieCache:true}});if(!bound||bound.user.id!==expected)throw new DomainError(401,"unauthenticated","Your account session changed.");}
      }
    }
    if (path === "/api/auth/sign-out") {
      // The identity library intentionally swallows deletion errors. Confirm DB
      // revocation first so clearing the browser cookie cannot hide an active,
      // replayable session when the database refuses the delete.
      const session = await runtime().auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
      if (session) await runtime().authDb.session.deleteMany({ where: { id: session.session.id, userId: session.user.id } });
    }
    const response = await runtime().legacyAuth!.handler(body === undefined ? request : new Request(request.url, { method: "POST", headers: request.headers, body }));
    response.headers.set("Cache-Control", "no-store");
    if (response.ok && path === "/api/auth/sign-in/email" && body) {
      const input = JSON.parse(body);
      const result = await response.clone().json();
      if ((result.token || result.user) && typeof input.email === "string" && typeof input.password === "string") {
        const user = await runtime().authDb.user.findUnique({ where: { email: input.email.toLowerCase() } });
        const account = user && await runtime().authDb.account.findFirst({ where: { userId: user.id, providerId: "credential" } });
        if (account?.password && !account.password.startsWith("rr-scrypt-v1$")) {
          const password = await hashPassword(input.password);
          await runtime().authDb.account.updateMany({ where: { id: account.id, password: account.password }, data: { password } });
        }
      }
    }
    if (["/api/auth/sign-in/email", "/api/auth/sign-up/email", "/api/auth/request-password-reset"].includes(path)) {
      await wait(Math.max(0, 250 - (performance.now() - started)));
    }
    return response;
  } catch (error) {
    if (!(error instanceof DomainError)) {
      console.error("RenewRelay identity boundary failed", { name: error instanceof Error ? error.name : "UnknownError" });
    }
    const status = error instanceof DomainError ? error.status : 500;
    return Response.json({ error: { code: error instanceof DomainError ? error.code : "internal_error",
      message: error instanceof DomainError ? error.message : "The request could not be completed.", requestId: randomUUID() } },
      { status, headers: { "Cache-Control": "no-store", ...(status === 429 ? { "Retry-After": String(error instanceof DomainError ? error.retryAfter : 60) } : {}) } });
  }
}
