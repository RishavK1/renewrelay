import { execFileSync } from "node:child_process";
import { postgresTool } from "./postgres-test-tools.mjs";
const mode = process.argv[2];
if (!["audit", "load", "signup", "foundation", "burst"].includes(mode)) throw new Error("Choose audit, load, signup, foundation or burst");
const source = new URL(process.env.MIGRATION_DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1"].includes(source.hostname)) throw new Error("Use an isolated local test server");
const database = `renewrelay_audit_${mode}_${Date.now()}`;
const env = { ...process.env, PGHOST: source.hostname, PGPORT: source.port || "5432", PGUSER: decodeURIComponent(source.username), PGPASSWORD: decodeURIComponent(source.password), PGDATABASE: source.pathname.slice(1) };
postgresTool("createdb", [database], { env });
for (const name of ["MIGRATION_DATABASE_URL", "DATABASE_URL", "AUTH_DATABASE_URL", "WORKER_DATABASE_URL"]) {
  const url = new URL(env[name]);
  if (url.hostname !== source.hostname || url.port !== source.port) throw new Error("All fixture connections must use the same local server");
  url.pathname = "/" + database; env[name] = url.toString();
}
env.PGDATABASE = database;
if(["signup","foundation"].includes(mode))env.RR_TEST_LEGACY_AUTH="true";
if(mode === "foundation"){env.BETTER_AUTH_URL="http://127.0.0.1:3559";env.SMTP_URL="smtp://127.0.0.1:3548";env.RR_TEST_NEXT_MODE="start";}
execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env, stdio: "inherit" });
postgresTool("psql", ["-v", "ON_ERROR_STOP=1", "-f", "packages/db/grant-runtime.sql"], { env });
console.log(`Isolated ${mode} database: ${database}`);
const target = mode === "burst" ? "tests/registration-burst.integration.mjs" : mode === "audit" ? "scripts/audit-synthetic.mjs" : mode === "load" ? "scripts/test-dispatch-load.mjs" : mode === "foundation" ? "tests/foundation.e2e.mjs" : "tests/signup.integration.mjs";
execFileSync(process.execPath, ["--import", "tsx", ...(["signup", "foundation"].includes(mode) ? ["--test"] : []), target], { env, stdio: "inherit" });
