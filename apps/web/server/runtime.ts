import { recordIdentityEvent } from "../../../packages/domain/identity-audit";
import { twoFactor } from "better-auth/plugins/two-factor";
import { hashPassword, verifyPassword } from "../../../packages/domain/passwords";
import { betterAuth } from "better-auth/minimal";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { webConfig } from "../../../packages/contracts/environment";
import { openDatabase } from "../../../packages/db/database";
import { InviteCredentials } from "../../../packages/domain/invite-credentials";
import { createMailer } from "../../../packages/integrations/smtp";

function createRuntime() {
  const config = webConfig();
  const url = new URL(config.BETTER_AUTH_URL);
  const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!localHttp && url.protocol !== "https:") || url.href !== `${url.origin}/`) {
    throw new Error("BETTER_AUTH_URL must be an HTTPS origin or a local HTTP origin.");
  }

  const db = openDatabase(config.DATABASE_URL);
  const authDb = openDatabase(config.AUTH_DATABASE_URL, 4);
  const sendMail = createMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
  const auth = betterAuth({
    baseURL: url.origin,
    secret: config.BETTER_AUTH_SECRET,
    database: prismaAdapter(authDb, { provider: "postgresql", transaction: true }),
    trustedOrigins: [url.origin],
    logger: { level: "error", log: level => console.error("RenewRelay identity library event", { level }) },
    appName: "RenewRelay",
    plugins: [twoFactor({ issuer: "RenewRelay" })],
    session: { additionalFields: { mfaVerifiedAt: { type: "date", required: false, input: false } }, freshAge: 600, expiresIn: 60 * 60 * 24 * 7, cookieCache: { enabled: false } },
    advanced: {
      useSecureCookies: !localHttp,
      ipAddress: { ipAddressHeaders: config.TRUSTED_CLIENT_IP_HEADER ? [config.TRUSTED_CLIENT_IP_HEADER] : [] },
    },
    // Session reads use our atomic fixed-window 600/minute IP budget in the
    // allowlisted auth route. The library's idle-window counter otherwise keeps
    // growing during active navigation. Login/MFA special limits stay enabled.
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
            text: `Use this link to choose a new RenewRelay password. It expires in 1 hour and works once.\n\n${link.href}\n\nChanging your password signs out existing sessions. Your authenticator stays enabled. If you didn’t request this, you can ignore this email; your password has not changed.` });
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

  return { db, authDb, auth, sendMail, trustedIpHeader: config.TRUSTED_CLIENT_IP_HEADER, decisionSecret: config.BETTER_AUTH_SECRET, origin: url.origin, credentials: new InviteCredentials(Buffer.from(config.INVITE_ENCRYPTION_KEY, "base64url")) };
}

const cache = globalThis as typeof globalThis & { renewRelayRuntime?: ReturnType<typeof createRuntime> };

export function runtime() {
  return cache.renewRelayRuntime ??= createRuntime();
}
