"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClientsList } from "../../../../packages/ui/clients/client-views";
import { AddClientDialog } from "../../../../packages/ui/clients/add-client-dialog";
import { AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import type { ClientView } from "../../../../packages/ui/clients/contracts";
import type { DecisionFailure } from "../../../../packages/ui/decisions/contracts";
import type { WorkspaceView } from "../../../../packages/ui/workspace/contracts";
import { workspaceAction } from "../workspace/workspace-action";
import { clientCreateAction, clientListAction, type ClientPage } from "./client-action";

export function ClientsScreen({ identity, workspaceId }: { identity: { id: string; mfaEnabled: boolean }; workspaceId: string }) {
  const actions = useMemo(() => ({ workspace: workspaceAction(identity.id), list: clientListAction(identity.id, workspaceId), create: clientCreateAction(identity.id, workspaceId) }), [identity.id, workspaceId]);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null);
  const [page, setPage] = useState<ClientPage | null>(null);
  const [failure, setFailure] = useState<DecisionFailure | null>(null);
  const [busy, setBusy] = useState(false), [visible, setVisible] = useState(false), [open, setOpen] = useState(false);
  const [created, setCreated] = useState<ClientView | null>(null);
  const [readOnly, setReadOnly] = useState(false), [remaining, setRemaining] = useState(0);
  const request = useRef<AbortController | null>(null), revision = useRef(0), retryAt = useRef(0);
  const blocked = !!failure && ["unauthenticated", "session_unconfirmed", "mfa_required", "email_unverified", "forbidden", "not_found", "workspace_deleting"].includes(failure.code);
  const loadRef = useRef<(after?: string) => Promise<void>>(async () => {});
  async function load(after?: string) {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    const current = ++revision.current; setBusy(true); setFailure(null); setVisible(false);
    const access = await actions.workspace({ operation: "open", workspaceId }, controller.signal);
    if (controller.signal.aborted || current !== revision.current) return;
    const result = access.status === "success" ? await actions.list(after, controller.signal) : access;
    if (controller.signal.aborted || current !== revision.current) return;
    if (access.status === "success" && access.operation === "open" && result.status === "success" && "page" in result) {
      setWorkspace(access.workspace); setPage(previous => ({ items: after && previous ? [...previous.items, ...result.page.items] : result.page.items, nextCursor: result.page.nextCursor })); setVisible(true); setReadOnly(false);
    } else if (result.status === "error") {
      setFailure(result);
      if (result.retryAfterSeconds) { retryAt.current = Date.now() + result.retryAfterSeconds * 1000; setRemaining(result.retryAfterSeconds); }
    }
    setBusy(false); request.current = null;
  }
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
    const visibility = () => {
      request.current?.abort(); ++revision.current; setVisible(false);
      if (document.visibilityState === "visible") void loadRef.current();
    };
    const hide = () => { request.current?.abort(); ++revision.current; setVisible(false); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void loadRef.current(); };
    document.addEventListener("visibilitychange", visibility); window.addEventListener("pagehide", hide); window.addEventListener("pageshow", restore);
    return () => { request.current?.abort(); ++revision.current; document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", restore); };
  }, [actions]);
  useEffect(() => {
    if (!remaining) return;
    const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [remaining]);
  const create: typeof actions.create = async (draft, signal) => {
    const result = await actions.create(draft, signal);
    if (result.status === "error" && result.code === "workspace_read_only") setReadOnly(true);
    return result;
  };
  const recovery = failure?.code === "unauthenticated" ? "/login" : failure?.code === "email_unverified" ? "/check-email" : failure?.code === "mfa_required" ? identity.mfaEnabled ? "/two-factor" : "/setup-authenticator" : null;
  return <div className="rr-workspace-app"><header className="rr-workspace-app__header"><a className="rr-dashboard__brand" href="/workspaces">RenewRelay</a><a className="rr-clients__outline-action" href="/account">Your account</a></header>
    <main id="main-content" className="rr-workspace-app__main">
      <div className="rr-workspace-app__actions rr-client-app__nav"><a className="rr-clients__outline-action" href={`/workspaces/${workspaceId}`}>Workspace overview</a><a className="rr-clients__outline-action" href="/workspaces">Choose workspace</a><button className="rr-clients__outline-action" disabled={busy || remaining > 0 || open} onClick={() => void load()}>{remaining ? `Try again in ${remaining}s` : "Refresh clients"}</button></div>
      {busy && <p role="status">Checking workspace access and loading clients…</p>}
      {failure && <section className="rr-workspace-app__status"><h1>Clients couldn’t be loaded</h1><AuthNotice error>{failure.message}</AuthNotice><div className="rr-workspace-app__actions"><button className="rr-dashboard__primary" disabled={busy || remaining > 0} onClick={() => void load()}>Retry client list</button>{recovery && <a className="rr-clients__outline-action" href={recovery}>Restore account access</a>}</div></section>}
      <div hidden={!visible || blocked}>
        {workspace && <p className="rr-client-app__context">{workspace.name}</p>}
        {readOnly && <AuthNotice>This workspace does not currently allow adding clients. Existing records remain available.</AuthNotice>}
        {page && <ClientsList clients={page.items} canWrite={!readOnly && !busy} onAdd={() => setOpen(true)} clientHref={id => `/workspaces/${workspaceId}/clients/${id}`} nextCursor={page.nextCursor} onLoadMore={!busy && !remaining && !open ? () => void load(page.nextCursor ?? undefined) : undefined} />}
        {created && <AuthNotice>Client added: <strong>{created.name}</strong>. Refresh the list to load its current page. Open the client to manage contacts. Renewal details will be connected separately.</AuthNotice>}
      </div>
      {workspace && <AddClientDialog open={open} suspended={!visible || blocked} workspace={workspace} canCreateClient={!readOnly} action={create} onClose={() => { setOpen(false); void load(); }} onCreated={client => setCreated(client)} />}
    </main></div>;
}
