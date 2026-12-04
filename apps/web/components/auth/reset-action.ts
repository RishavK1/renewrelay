import type { AuthAction, AuthResult } from "../../../../packages/ui/auth/contracts";

export const validResetToken = (token: string | null): token is string => !!token && /^[A-Za-z0-9_-]{16,128}$/.test(token);

export function resetAction(token: string | null): AuthAction {
  return async (command, signal) => {
    const request = command.operation === "request-reset";
    if (!request && command.operation !== "reset-password") return { status: "error", message: "This action is not supported here." };
    if (!request && !validResetToken(token)) return { status: "error", code: "invalid_token", message: "This reset link is invalid or has expired. Request a new link." };
    const response = await fetch(request ? "/api/auth/request-password-reset" : "/api/auth/reset-password", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]), headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command.operation === "request-reset" ? { email: command.email } : { token, newPassword: command.newPassword }),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After") ?? 60);
      return { status: "error", code: "rate_limited", message: "Too many attempts. Wait before trying again.", retryAfterSeconds: Number.isFinite(seconds) ? Math.min(3600, Math.max(1, Math.ceil(seconds))) : 60 };
    }
    const value: unknown = await response.json().catch(() => null);
    if (response.ok && value && typeof value === "object" && "status" in value && value.status === true) return { status: "success" };
    let code: unknown;
    if(value && typeof value === "object"){
      if("code" in value)code=value.code;
      if("error" in value && value.error && typeof value.error === "object" && "code" in value.error)code=value.error.code;
    }
    if (!request && code === "INVALID_TOKEN") return { status: "error", code: "invalid_token", message: "This reset link is invalid or has expired. Request a new link." };
    if (!request && (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG")) return { status: "error", message: "Use between 12 and 128 characters." };
    return { status: "error", message: "We couldn’t complete that request. Try again shortly." } satisfies AuthResult;
  };
}
