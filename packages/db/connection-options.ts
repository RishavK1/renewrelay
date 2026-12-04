import { supabaseConnectionMatches } from "../contracts/database-connection";
import { supabaseDatabaseCa } from "./supabase-ca";

/** Give pg the pinned database CA explicitly. A URL sslmode would overwrite
 * the driver's ssl.ca object, so remove it only after full hosted validation. */
export function databaseConnectionOptions(connectionString: string) {
  const url = new URL(connectionString);
  const hosted = /^db\.[a-z]{20}\.supabase\.co$/.test(url.hostname) || url.hostname.endsWith(".pooler.supabase.com");
  if (!hosted) return { connectionString };
  const username = decodeURIComponent(url.username);
  const project = url.hostname.endsWith(".pooler.supabase.com") ? username.split(".")[1] : url.hostname.split(".")[1];
  const role = username.split(".")[0];
  if (!role || !["renewrelay_app", "renewrelay_auth", "renewrelay_worker", "renewrelay_migrator"].includes(role) || !supabaseConnectionMatches(connectionString, role, project)) {
    throw new Error("Invalid hosted database connection settings.");
  }
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), ssl: { ca: supabaseDatabaseCa, rejectUnauthorized: true, minVersion: "TLSv1.2" as const } };
}
