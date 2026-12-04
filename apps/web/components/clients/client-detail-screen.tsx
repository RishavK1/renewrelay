"use client";
import { DashboardLoading } from "../../../../packages/ui/dashboard/dashboard-loading";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClientDetails } from "../../../../packages/ui/clients/client-views";
import { ClientRecordEditor } from "../../../../packages/ui/clients/record-editor";
import { ClientArchiveDialog, type ArchiveTarget } from "../../../../packages/ui/clients/archive-dialog";
import { AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import type { ClientView, ClientEditorTarget, ClientRecordAction, ClientRecordResult } from "../../../../packages/ui/clients/contracts";
import { workspaceAction } from "../workspace/workspace-action";
import { clientDetailReads, clientRecordAction, type ContactPage } from "./record-action";
type Failure = Extract<ClientRecordResult, { status: "error" }>;
export function ClientDetailScreen({ identity, workspaceId, clientId }: { identity: { id: string; }; workspaceId: string; clientId: string }) {
  const actions = useMemo(() => ({ workspace: workspaceAction(identity.id), reads: clientDetailReads(identity.id, workspaceId, clientId), edit: clientRecordAction(identity.id, workspaceId), archive: clientRecordAction(identity.id, workspaceId) }), [identity.id, workspaceId, clientId]);
  const [client, setClient] = useState<ClientView | null>(null), [contacts, setContacts] = useState<ContactPage | null>(null);
  const [visible, setVisible] = useState(false), [busy, setBusy] = useState(false), [failure, setFailure] = useState<Failure | null>(null);
  const [editor, setEditor] = useState<ClientEditorTarget | null>(null), [archive, setArchive] = useState<ArchiveTarget | null>(null), [readOnly, setReadOnly] = useState(false), [notice, setNotice] = useState("");
  const [remaining, setRemaining] = useState(0), retryAt = useRef(0), request = useRef<AbortController | null>(null), revision = useRef(0), focusAfterLoad = useRef(false);
  const attemptedEdit = useRef(false);
  const loadRef = useRef<(after?: string) => Promise<void>>(async () => {});
  async function load(after?: string) {
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    const current = ++revision.current;  setBusy(true); setFailure(null);
    const access = await actions.workspace({ operation: "open", workspaceId }, controller.signal);
    if (controller.signal.aborted || current !== revision.current) return;
    const results = access.status === "success" ? await Promise.all([actions.reads.client(controller.signal), actions.reads.contacts(after, controller.signal)]) : null;
    if (controller.signal.aborted || current !== revision.current) return;
    const rejected = access.status === "error" ? access : results?.find(result => result.status === "error");
    if (rejected?.status === "error") { setVisible(false); setFailure(rejected); if (rejected.retryAfterSeconds) { retryAt.current = Date.now() + rejected.retryAfterSeconds * 1000; setRemaining(rejected.retryAfterSeconds); } }
    else if (access.status === "success" && access.operation === "open" && results?.[0].status === "success" && results[1].status === "success") {
      const next = results[1].page;
      setClient(results[0].client); setContacts(previous => ({ items: after && previous ? [...previous.items, ...next.items] : next.items, nextCursor: next.nextCursor })); setVisible(true);
      if (focusAfterLoad.current) { focusAfterLoad.current = false; window.requestAnimationFrame(() => document.querySelector<HTMLElement>(".rr-dashboard__page-heading h1")?.focus({ preventScroll: true })); }
    }
    setBusy(false); request.current = null;
  }
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
    const hide = () => { request.current?.abort(); ++revision.current; setVisible(false); };
    const visibility = () => { hide(); if (document.visibilityState === "visible") void loadRef.current(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void loadRef.current(); };
    document.addEventListener("visibilitychange", visibility); window.addEventListener("pagehide", hide); window.addEventListener("pageshow", restore);
    return () => { hide(); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", restore); };
  }, [actions]);
  useEffect(() => { if (!remaining) return; const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))), 1000); return () => window.clearInterval(timer); }, [remaining]);
  const save: ClientRecordAction = async (command, signal) => { attemptedEdit.current = true; const result = await actions.edit(command, signal); if (result.status === "error" && result.code === "workspace_read_only") setReadOnly(true); return result; };
  const archiveAction: ClientRecordAction = async (command, signal) => { attemptedEdit.current = true; const result = await actions.archive(command, signal); if (result.status === "error" && result.code === "workspace_read_only") setReadOnly(true); return result; };
  const recovery = failure?.code === "unauthenticated" ? "/login" : failure?.code === "email_unverified" ? "/check-email" : null;
  const modal = !!editor || !!archive;
  function saved(message: string) { attemptedEdit.current = false; focusAfterLoad.current = true; setEditor(null); setArchive(null); setNotice(message); void load(); }
  return <div className="rr-workspace-app rr-clients-workspace"><section className="rr-workspace-app__main">

    {busy && <DashboardLoading label="Loading client" initial={!visible} />}
    {failure && <section className="rr-workspace-app__status"><h1>Client details couldn’t be loaded</h1><AuthNotice error>{failure.message}</AuthNotice><div className="rr-workspace-app__actions"><button className="rr-dashboard__primary" disabled={busy || remaining > 0} onClick={() => void load()}>Retry client details</button>{recovery && <a className="rr-clients__outline-action" href={recovery}>Restore account access</a>}</div></section>}
    <div inert={busy || modal} hidden={!visible}>
      {notice && <div className="rr-clients__notice" role="status"><AuthNotice>{notice}</AuthNotice></div>}
      {readOnly && <AuthNotice>This workspace currently permits reading only. Changes are unavailable.</AuthNotice>}
      {client && contacts && <ClientDetails refreshAction={<button className="rr-clients__text-action" disabled={busy || modal || remaining > 0} onClick={() => { setReadOnly(false); void load(); }}>{remaining ? `Try again in ${remaining}s` : "Refresh"}</button>} client={client} contacts={contacts.items} canWrite={!readOnly} allClientsHref={`/workspaces/${workspaceId}/clients`} renewalsHref={`/workspaces/${workspaceId}/renewals?client=${client.id}`} newRenewalHref={`/workspaces/${workspaceId}/renewals/new?client=${client.id}`} onRename={() => setEditor({ kind: "client", client })} onAddContact={() => setEditor({ kind: "contact-create", client })} onEditContact={contact => setEditor({ kind: "contact-edit", client, contact })} onArchiveClient={() => setArchive({ client })} onArchiveContact={contact => setArchive({ client, contact })} nextCursor={contacts.nextCursor} onLoadMore={!busy && !modal && !remaining ? () => void load(contacts.nextCursor ?? undefined) : undefined} />}
    </div>
    {editor && <ClientRecordEditor target={editor} open suspended={!visible} canWrite={!readOnly} action={save} onClose={() => { setEditor(null); if (attemptedEdit.current) { attemptedEdit.current = false; focusAfterLoad.current = true; void load(); } }} onSaved={record => saved(`${record.name} saved.${"email" in record ? " No email was sent." : ""}`)} />}
    {archive && <ClientArchiveDialog target={archive} suspended={!visible} action={archiveAction} onClose={() => { setArchive(null); if (attemptedEdit.current) { attemptedEdit.current = false; focusAfterLoad.current = true; void load(); } }} onSaved={() => saved(`${archive.contact?.name ?? archive.client.name} archived.`)} />}
  </section></div>;
}
