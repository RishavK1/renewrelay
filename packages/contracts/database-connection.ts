/** Keep Supavisor's project-qualified login distinct from the actual database role. */
export function databaseRoleMatches(value: string, role: string) {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) return false;
    // pg accepts query-string credentials/hosts ahead of URL authority fields.
    // Reject those overrides before validating the role or project pin.
    for (const key of url.searchParams.keys()) {
      if (["host", "hostaddr", "port", "user", "username", "password", "dbname", "database", "options", "service", "servicefile"].includes(key.toLowerCase())) return false;
    }
    const user = decodeURIComponent(url.username);
    return user === role || new RegExp(`^${role}\\.[a-z]{20}$`).test(user)
      && url.hostname.endsWith(".pooler.supabase.com");
  } catch { return false; }
}

/** Hosted connections require an explicit project pin, verified TLS and a database. */
export function supabaseConnectionMatches(value: string, role: string, project: string | undefined) {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) return false;
    const direct = /^db\.[a-z]{20}\.supabase\.co$/.test(url.hostname);
    const pooled = url.hostname.endsWith(".pooler.supabase.com");
    const user = decodeURIComponent(url.username);
    if (!direct && !pooled) return user === role && !project;
    if (!project || !/^[a-z]{20}$/.test(project) || !databaseRoleMatches(value, role)) return false;
    if (url.searchParams.getAll("sslmode").length !== 1 || url.searchParams.get("sslmode") !== "verify-full") return false;
    if (url.pathname !== "/postgres" || url.hash) return false;
    // CA overrides / alternate TLS parameters can silently change pg's SSL behavior.
    for (const key of url.searchParams.keys()) {
      if (key !== "sslmode") return false;
    }
    return direct ? url.hostname === `db.${project}.supabase.co` && user === role && ["", "5432"].includes(url.port)
      : user === `${role}.${project}` && ["5432", "6543"].includes(url.port);
  } catch { return false; }
}
