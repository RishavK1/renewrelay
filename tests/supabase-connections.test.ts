import test from "node:test";
import assert from "node:assert/strict";
import { databaseRoleMatches, supabaseConnectionMatches } from "../packages/contracts/database-connection";
import { webConfig, workerConfig } from "../packages/contracts/environment";

const project = "abcdefghijklmnopqrst", other = "bcdefghijklmnopqrstu";
const pool = "aws-1-ap-south-1.pooler.supabase.com";
const connection = (role: string, port = "5432") => `postgresql://${role}.${project}:synthetic@${pool}:${port}/postgres?sslmode=verify-full`;
const common = { BETTER_AUTH_URL: "http://127.0.0.1:3000", INVITE_ENCRYPTION_KEY: "A".repeat(43), SMTP_URL: "smtp://127.0.0.1:1025", MAIL_FROM: "sender@example.test", SUPABASE_PROJECT_REF: project };
const config = { ...common, DATABASE_URL: connection("renewrelay_app"), AUTH_DATABASE_URL: connection("renewrelay_auth"), BETTER_AUTH_SECRET: "synthetic".repeat(8) };

test("Supabase pooler preserves distinct restricted runtime roles with an exact project pin", () => {
  assert.equal(webConfig(config).SUPABASE_PROJECT_REF, project);
  assert.equal(workerConfig({ ...common, WORKER_DATABASE_URL: connection("renewrelay_worker", "6543") }).WORKER_MAIL_CONCURRENCY, 4);
  assert.equal(supabaseConnectionMatches(`postgresql://renewrelay_app:synthetic@db.${project}.supabase.co:5432/postgres?sslmode=verify-full`, "renewrelay_app", project), true);
});

const rejected = [
  ["missing project pin", connection("renewrelay_app"), undefined],
  ["wrong project", connection("renewrelay_app"), other],
  ["privileged login", connection("postgres"), project],
  ["service-role login", connection("service_role"), project],
  ["another application's role", connection("renewrelay_worker"), project],
  ["missing verified TLS", connection("renewrelay_app").replace("?sslmode=verify-full", ""), project],
  ["TLS require is not verify-full", connection("renewrelay_app").replace("verify-full", "require"), project],
  ["disabled TLS", connection("renewrelay_app").replace("verify-full", "disable"), project],
  ["ambiguous TLS", connection("renewrelay_app") + "&sslmode=disable", project],
  ["TLS certificate override", connection("renewrelay_app") + "&sslcert=unexpected", project],
  ["alternate SSL option", connection("renewrelay_app") + "&ssl=true", project],
  ["wrong pooled database", connection("renewrelay_app").replace("/postgres?", "/other?"), project],
  ["wrong pooler port", connection("renewrelay_app", "7777"), project],
  ["host query override", connection("renewrelay_app") + "&host=example.test", project],
  ["privileged query login", connection("renewrelay_app") + "&user=postgres", project],
  ["query password override", connection("renewrelay_app") + "&password=unexpected", project],
  ["query database override", connection("renewrelay_app") + "&dbname=other", project],
  ["query connection options", connection("renewrelay_app") + "&options=-c%20role%3Dpostgres", project],
  ["unknown driver override", connection("renewrelay_app") + "&application_name=unexpected", project],
  ["wrong direct port", `postgresql://renewrelay_app:synthetic@db.${project}.supabase.co:7777/postgres?sslmode=verify-full`, project],
  ["suffix host spoof", connection("renewrelay_app").replace(pool, pool + ".example.test"), project],
  ["fragment credential", connection("renewrelay_app") + "#private", project],
  ["direct-host mismatch", `postgresql://renewrelay_app:synthetic@db.${other}.supabase.co/postgres?sslmode=verify-full`, project],
  ["direct-host pooled login", connection("renewrelay_app").replace(pool, `db.${project}.supabase.co`), project],
  ["unqualified pooler role", connection("renewrelay_app").replace(`renewrelay_app.${project}`, "renewrelay_app"), project],
  ["loopback fallback after hosted pin", "postgresql://renewrelay_app:synthetic@127.0.0.1/local", project],
  ["invalid project format", connection("renewrelay_app"), "invalid-project"],
  ["malformed URL", "not-a-database-url", project],
  ["wrong protocol", connection("renewrelay_app").replace("postgresql:", "https:"), project],
] as const;
for (const [name, value, pin] of rejected) {
  test(`Supabase connection rejects ${name}`, () => assert.equal(supabaseConnectionMatches(value, "renewrelay_app", pin), false));
}

test("existing unpinned restricted local connections remain compatible", () => {
  const local = "postgresql://renewrelay_app:synthetic@127.0.0.1/local";
  assert.equal(databaseRoleMatches(local, "renewrelay_app"), true);
  assert.equal(supabaseConnectionMatches(local, "renewrelay_app", undefined), true);
  assert.equal(databaseRoleMatches("not a url", "renewrelay_app"), false);
});

test("hosted configuration failures reveal names rather than credentials", () => {
  assert.throws(() => webConfig({ ...config, DATABASE_URL: connection("renewrelay_app").replace("synthetic", "DO_NOT_PRINT").replace("verify-full", "disable") }), error => error instanceof Error && error.message.includes("DATABASE_URL") && !error.message.includes("DO_NOT_PRINT"));
  assert.throws(() => webConfig({ ...config, SUPABASE_PROJECT_REF: other }));
});
