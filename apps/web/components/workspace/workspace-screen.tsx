"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import { WorkspaceDirectory, type WorkspaceDirectoryResult } from "../../../../packages/ui/workspace/workspace-directory";
import { workspaceAction } from "./workspace-action";

type Identity = { id: string; mfaEnabled: boolean };
export function WorkspaceScreen({ identity, workspaceId }: { identity: Identity; workspaceId?: string }) {
  const action = useMemo(() => workspaceAction(identity.id), [identity.id]);
  const [result, setResult] = useState<WorkspaceDirectoryResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const retryAt = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const mfaHref = identity.mfaEnabled ? "/two-factor" : "/setup-authenticator";
  useEffect(() => {
    let active = true;
    let request: AbortController | null = null;
    async function load() {
      request?.abort();
      const current = new AbortController(); request = current;
      setResult(null); setWaiting(false);
      const value = await action(workspaceId ? { operation: "open", workspaceId } : { operation: "list", limit: 25 }, current.signal);
      if (!active || current.signal.aborted) return;
      if (value.status === "error" && value.retryAfterSeconds) { retryAt.current = Date.now() + value.retryAfterSeconds * 1000; setRemaining(value.retryAfterSeconds); }
      setResult(value);
    }
    function visibility() {
      request?.abort(); setResult(null);
      if (document.visibilityState === "visible") void load();
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    const hide = () => { request?.abort(); setResult(null); };
    void load();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pageshow", restore); window.addEventListener("pagehide", hide);
    return () => { active = false; request?.abort(); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pageshow", restore); window.removeEventListener("pagehide", hide); };
  }, [action, workspaceId, attempt]);
  useEffect(() => {
    if (!remaining) return;
    const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [remaining]);
  return <div className="rr-workspace-app">
    <header className="rr-workspace-app__header"><a className="rr-dashboard__brand" href="/workspaces">RenewRelay</a><a className="rr-clients__outline-action" href="/account">Your account</a></header>
    <main id="main-content" className="rr-workspace-app__main">
      {!result ? <section className="rr-workspace-app__status"><h1>Checking your {workspaceId ? "workspace access" : "workspaces"}</h1><p role="status">Please wait while we confirm your account and memberships.</p></section>
        : result.status === "error" ? <section className="rr-workspace-app__status"><h1>{workspaceId ? "Workspace access isn’t confirmed" : "Workspaces aren’t available yet"}</h1><AuthNotice error>{result.message}</AuthNotice>{result.code==="workspace_deleting"&&workspaceId&&<div className="rr-workspace-app__actions"><a className="rr-clients__outline-action" href={`/workspaces/${workspaceId}/settings/deletion`}>Workspace recovery settings</a></div>}<div className="rr-workspace-app__actions"><button className="rr-dashboard__primary" disabled={remaining > 0} onClick={() => setAttempt(value => value + 1)}>{remaining ? `Try again in ${remaining}s` : "Retry access check"}</button>{["unauthenticated", "email_unverified", "mfa_required"].includes(result.code) && <a className="rr-clients__outline-action" href={result.code === "unauthenticated" ? "/login" : result.code === "email_unverified" ? "/check-email" : mfaHref}>Restore account access</a>}{workspaceId && <a className="rr-clients__outline-action" href="/workspaces">All workspaces</a>}</div></section>
        : result.operation === "list" ? <WorkspaceDirectory key={attempt} initialPage={result.page} currentId={null} action={action} createHref="/workspace-setup" accountHref="/account" mfaHref={mfaHref} onOpened={workspace => { setWaiting(true); window.location.assign(`/workspaces/${workspace.id}`); }} />
        : <section className="rr-workspaces"><div className="rr-dashboard__page-heading"><h1>{result.workspace.name}</h1><p>Your workspace access has been confirmed.</p></div><div className="rr-workspaces__context"><h2>Workspace selected</h2><dl><div><dt>Your role</dt><dd>{result.workspace.role[0]!.toUpperCase() + result.workspace.role.slice(1)}</dd></div><div><dt>Business timezone</dt><dd>{result.workspace.timezone}</dd></div></dl></div><AuthNotice>Clients, renewal workflows and client decisions are connected. Review delivery status separately from client instructions and provider outcomes.</AuthNotice><div className="rr-workspace-app__actions"><a className="rr-dashboard__primary" href={`/workspaces/${result.workspace.id}/renewals`}>View renewals</a><a className="rr-clients__outline-action" href={`/workspaces/${result.workspace.id}/clients`}>View clients</a><a className="rr-clients__outline-action" href={`/workspaces/${result.workspace.id}/deliveries`}>Delivery tracking</a>{result.workspace.role==="owner"&&<a className="rr-clients__outline-action" href={`/workspaces/${result.workspace.id}/alerts`}>Renewal alerts</a>}{result.workspace.role!=="member"&&<a className="rr-clients__outline-action" href={`/workspaces/${result.workspace.id}/team`}>Manage team</a>}{result.workspace.role!=="member"&&<a className="rr-clients__outline-action" href={`/workspaces/${result.workspace.id}/settings`}>Workspace settings</a>}<a className="rr-clients__outline-action" href="/workspaces">Choose another workspace</a><button className="rr-dashboard__primary" onClick={() => setAttempt(value => value + 1)}>Refresh access</button></div></section>}
      {waiting && <p role="status">Opening workspace…</p>}
    </main>
  </div>;
}
