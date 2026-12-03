"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthShell } from "../../../../packages/ui/auth/auth-shell";
import { AuthHeading, AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import { WorkspaceSetup } from "../../../../packages/ui/workspace/workspace-setup";
import { confirmSession } from "../auth/login-action";
import { createWorkspaceAction } from "./create-action";

export function CreateWorkspaceScreen({ userId }: { userId: string }) {
  const action = useMemo(() => createWorkspaceAction(userId), [userId]);
  const [state, setState] = useState<"checking" | "ready" | "expired" | "unknown">("checking");
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    async function check() {
      request?.abort(); const controller = new AbortController(); request = controller;
      const current = ++revision.current; setState("checking");
      try {
        const valid = await confirmSession(userId, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
        if (active && !controller.signal.aborted && current === revision.current) setState(valid ? "ready" : "expired");
      } catch { if (active && !controller.signal.aborted && current === revision.current) setState("unknown"); }
    }
    const visibility = () => {
      if (document.visibilityState === "visible") void check();
      else { request?.abort(); ++revision.current; setState("checking"); }
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void check(); };
    const hide = () => { request?.abort(); ++revision.current; setState("checking"); };
    void check(); document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pageshow", restore); window.addEventListener("pagehide", hide);
    return () => { active = false; request?.abort(); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pageshow", restore); window.removeEventListener("pagehide", hide); };
  }, [userId, attempt]);
  return <>
    {/* Keep the form mounted while checking so pending writes retain their retry key/body. */}
    <div hidden={state !== "ready"}><WorkspaceSetup mainId={state === "ready" ? "main-content" : "workspace-setup-hidden"} action={action} onContinue={workspace => window.location.assign(`/workspaces/${workspace.id}`)} /></div>
    {state !== "ready" && <AuthShell screen="workspace-setup">
      <AuthHeading title={state === "checking" ? "Checking your session" : "Workspace setup is paused"}>{state === "checking" ? "Please wait while we confirm your account." : "Confirm your account session before continuing with workspace setup."}</AuthHeading>
      {state === "checking" ? <p role="status">Please wait…</p> : <><AuthNotice error>{state === "expired" ? "Your session has ended or changed. Log in with the original account to continue." : "We couldn’t confirm your session. Check your connection and retry."}</AuthNotice><button className="rr-auth__submit rr-auth__after-form" onClick={() => setAttempt(value => value + 1)}>Retry session check</button><a className="rr-auth__text-button" href="/login">Log in again</a><a className="rr-auth__text-button" href="/workspaces">Check your workspaces</a></>}
    </AuthShell>}
  </>;
}
