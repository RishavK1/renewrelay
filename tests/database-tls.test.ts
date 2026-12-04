import test from "node:test";
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { databaseConnectionOptions } from "../packages/db/connection-options";
import { supabaseDatabaseCa } from "../packages/db/supabase-ca";

const url = "postgresql://renewrelay_auth.abcdefghijklmnopqrst:synthetic@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full";
test("Supabase database driver pins its own CA while retaining certificate and hostname checks", () => {
  const options = databaseConnectionOptions(url);
  assert.equal(new URL(options.connectionString).searchParams.has("sslmode"), false);
  assert.equal(options.ssl?.rejectUnauthorized, true);
  assert.equal(options.ssl?.minVersion, "TLSv1.2");
  const cert = new X509Certificate(options.ssl?.ca ?? "");
  assert.equal(cert.ca, true);
  assert.equal(cert.fingerprint256, "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
  assert.equal(cert.verify(cert.publicKey), true);
  assert.ok(new Date(cert.validTo) > new Date());
  assert.equal(options.ssl?.ca, supabaseDatabaseCa);
});
test("Supabase driver refuses insecure or overridden TLS and local DB keeps its explicit existing settings", () => {
  for (const connection of [url.replace("verify-full", "require"), url + "&sslmode=disable", url + "&host=foreign.example.test", url + "&user=postgres", url + "&sslrootcert=unexpected"]) {
    assert.throws(() => databaseConnectionOptions(connection), error => error instanceof Error && !error.message.includes("synthetic"));
  }
  const local = "postgresql://renewrelay_auth:synthetic@127.0.0.1:35432/renewrelay";
  assert.deepEqual(databaseConnectionOptions(local), { connectionString: local });
});
