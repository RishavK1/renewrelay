import { recordIdentityEvent } from "../../../packages/domain/identity-audit";
import { hashPassword, verifyPassword } from "../../../packages/domain/passwords";
import { betterAuth } from "better-auth/minimal";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import type { webConfig } from "../../../packages/contracts/environment";
import type { PrismaClient } from "../../../packages/db/generated/client";
import type { Mailer } from "../../../packages/integrations/smtp";

/** Retained solely for the isolated historical HTTP/domain regression fixtures.
 * Never selected implicitly, on hosted databases, or in a deployed environment. */
export function createLegacyFixtureAuth(config: ReturnType<typeof webConfig>, authDb: PrismaClient, sendMail: Mailer, url: URL, localHttp: boolean) {
  const urls=[config.DATABASE_URL,config.AUTH_DATABASE_URL].map(value=>new URL(value));
  if(process.env.RR_TEST_LEGACY_AUTH!=="true" || config.RENEWRELAY_ENV!=="local" || config.SUPABASE_PROJECT_REF || !localHttp || urls.some(value=>!["127.0.0.1","localhost"].includes(value.hostname)||!/^\/renewrelay_audit_(signup|foundation)_\d+$/.test(value.pathname))) throw new Error("Legacy identity is restricted to isolated regression databases.");
  return betterAuth({
    baseURL: url.origin,
    secret: config.BETTER_AUTH_SECRET,
    database: prismaAdapter(authDb, { provider: "postgresql", transaction: true }),
    trustedOrigins: [url.origin],
    logger: { level: "error", log: level => console.error("RenewRelay identity library event", { level }) },
    appName: "RenewRelay",
    session: { freshAge: 600, expiresIn: 60 * 60 * 24 * 7, cookieCache: { enabled: false } },
    advanced: {
      useSecureCookies: !localHttp,
      ipAddress: { ipAddressHeaders: config.TRUSTED_CLIENT_IP_HEADER ? [config.TRUSTED_CLIENT_IP_HEADER] : [] },
    },
    // Session reads use our atomic fixed-window 600/minute IP budget in the
    // allowlisted auth route. The library's idle-window counter otherwise keeps
    // growing during active navigation. Login special limits stay enabled.
    rateLimit: { enabled: true, storage: "database", customRules: { "/get-session": false } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      password: { hash: hashPassword, verify: verifyPassword },
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      onPasswordReset: async ({ user }) => { await recordIdentityEvent(authDb, user.id, "password.reset"); },
      async sendResetPassword({ user, token }) {
        const link = new URL("/reset-password", url.origin);
        link.hash = new URLSearchParams({ token }).toString();
        try {
          await sendMail({ to: user.email, subject: "Reset your RenewRelay password",
            text: `Use this link to choose a new RenewRelay password. It expires in 1 hour and works once.\n\n${link.href}\n\nChanging your password signs out existing sessions. If you didn’t request this, you can ignore this email; your password has not changed.` });
        } catch {
          // Match the unknown-address response even when SMTP is unavailable.
          console.error("RenewRelay password reset email delivery failed");
        }
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: 3600,
      async sendVerificationEmail({ user, token }) {
        const link = new URL("/verify-email", url.origin);
        link.hash = new URLSearchParams({ token }).toString();
        try {
          await sendMail({ to: user.email, subject: "Verify your RenewRelay email",
            text: `Verify your email address to continue to RenewRelay. This link expires in 1 hour.\n\n${link.href}\n\nIf you didn’t create an account or request this email, you can ignore it. This link does not sign you in.` });
        } catch {
          // Do not turn SMTP failure into an account-existence oracle on resend.
          // No delivery claim or verification mutation; the user can request again.
          console.error("RenewRelay verification email delivery failed");
        }
      },
    },
    onAPIError: {
      onError(error) {
        console.error("RenewRelay identity request failed", error instanceof Error ? error.name : "UnknownError");
      },
    },
  });
}
