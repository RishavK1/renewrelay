"use client";
import { useEffect, useRef, useState } from "react";
import { AuthShell } from "../../../../packages/ui/auth/auth-shell";
import { AuthHeading } from "../../../../packages/ui/auth/auth-fields";
import { EmailForm, ResetPasswordForm } from "../../../../packages/ui/auth/auth-forms";
import { resetAction, validResetToken } from "./reset-action";

const stay = () => {};
export function ForgotPasswordScreen() {
  return <AuthShell screen="forgot-password"><EmailForm kind="reset" action={resetAction(null)} onNavigate={stay} /></AuthShell>;
}
export function ResetScreen() {
  const material = useRef<{ token: string | null; revision: number } | null>(null);
  const [link, setLink] = useState<{ token: string | null; revision: number } | null>(null);
  useEffect(() => {
    function read() {
      const token = new URLSearchParams(window.location.hash.slice(1)).get("token");
      window.history.replaceState(window.history.state, "", "/reset-password");
      material.current = { token: validResetToken(token) ? token : null, revision: (material.current?.revision ?? 0) + 1 };
      setLink(material.current);
    }
    // Strict Mode replay must not replace the in-memory token with an empty URL.
    if (!material.current) read(); else setLink(material.current);
    const clear = () => { material.current = null; setLink(null); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("hashchange", read);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => { window.removeEventListener("hashchange", read); window.removeEventListener("pagehide", clear); window.removeEventListener("pageshow", restore); };
  }, []);
  return <AuthShell screen="reset-password">{!link ? <AuthHeading title="Opening your reset link">Please wait…</AuthHeading>
    : <ResetPasswordForm key={link.revision} invalidLink={!link.token} action={resetAction(link.token)} onNavigate={stay} />}</AuthShell>;
}
