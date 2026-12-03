// This entry point deliberately cannot select a hosted app, SMTP relay or Resend.
let local = false;
try {
  const smtp = new URL(process.env.SMTP_URL), app = new URL(process.env.BETTER_AUTH_URL);
  const database = new URL(process.env.WORKER_DATABASE_URL);
  const loopback = host => ["127.0.0.1", "localhost", "[::1]"].includes(host);
  local = (process.env.RENEWRELAY_ENV ?? "local") === "local" && loopback(smtp.hostname) && loopback(app.hostname) && loopback(database.hostname)
    && ["postgres:", "postgresql:"].includes(database.protocol) && ["smtp:", "smtps:"].includes(smtp.protocol) && ["http:", "https:"].includes(app.protocol);
} catch { /* Configuration values must never appear in the error output. */ }
if (!local) throw new Error("Local worker requires loopback database, app and SMTP services in the local environment.");
process.env.OUTBOUND_MAIL_ENABLED = "true";
process.env.RAZORPAY_BILLING_ENABLED = "false";
process.env.WORKSPACE_PURGE_ENABLED = "false";
delete process.env.RESEND_API_KEY;
await import("../apps/worker/main.ts");
