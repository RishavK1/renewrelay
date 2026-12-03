"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import { RenewalQueue, RenewalDetails } from "../../../../packages/ui/renewals/renewal-views";
import { RenewalForm } from "../../../../packages/ui/renewals/renewal-form";
import { RenewalEditForm } from "../../../../packages/ui/renewals/renewal-edit-form";
import { QueueFilters } from "../../../../packages/ui/renewals/queue-filters";
import type { RenewalFilters } from "../../../../packages/ui/renewals/organization-contracts";
import type { WorkspaceView } from "../../../../packages/ui/workspace/contracts";
import type { DecisionFailure } from "../../../../packages/ui/decisions/contracts";
import { workspaceAction } from "../workspace/workspace-action";
import { clientDetailReads } from "../clients/record-action";
import { clientListAction, type ClientPage } from "../clients/client-action";
import { renewalCreateAction, renewalActivateAction, renewalReviseAction, renewalReads, renewalFailure, type RenewalPage, type RenewalDetail, type OperatorPage } from "./renewal-action";
type Mode = "list" | "new" | "detail" | "edit" | "activate";
export function RenewalScreen({ identity, workspaceId, mode, cycleId, initialClientId, initialBucket }: { identity: { id: string; mfaEnabled: boolean }; workspaceId: string; mode: Mode; cycleId?: string; initialClientId?: string; initialBucket?:RenewalFilters["bucket"] }) {
  const base = `/workspaces/${workspaceId}`, listHref = `${base}/renewals`, detailHref = (id: string) => `${listHref}/${id}`;
  const actions = useMemo(() => ({ workspace: workspaceAction(identity.id), reads: renewalReads(identity.id, workspaceId), clients: clientListAction(identity.id, workspaceId), create: renewalCreateAction(identity.id, workspaceId), revise: renewalReviseAction(identity.id, workspaceId, cycleId ?? ""), activate: renewalActivateAction(identity.id, workspaceId, cycleId ?? "") }), [identity.id, workspaceId, cycleId]);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null), [page, setPage] = useState<RenewalPage | null>(null), [detail, setDetail] = useState<RenewalDetail | null>(null), [editBase, setEditBase] = useState<RenewalDetail | null>(null);
  const [clients, setClients] = useState<ClientPage | null>(null), [operators, setOperators] = useState<OperatorPage | null>(null);
  const [activatedVersion, setActivatedVersion] = useState<number | null>(null);
  const [selectedClientId, setSelectedClientId] = useState(initialClientId);
  const [filters, setFilters] = useState<RenewalFilters>({ limit: 25, ...(mode==="list"&&initialBucket?{bucket:initialBucket}:{}), ...(mode === "list" && initialClientId ? { clientId: initialClientId } : {}) }), [busy, setBusy] = useState(false), [visible, setVisible] = useState(false), [failure, setFailure] = useState<DecisionFailure | null>(null), [readOnly, setReadOnly] = useState(false), [remaining, setRemaining] = useState(0);
  const request = useRef<AbortController | null>(null), revision = useRef(0), retryAt = useRef(0), loadRef = useRef<() => Promise<void>>(async () => {});
  // Keep existing forms mounted, but hidden, while verifying access on resume.
  async function load(after?: string, applied = filters) {
    request.current?.abort(); const controller = new AbortController(); request.current = controller; const current = ++revision.current;
    setVisible(false); setBusy(true); setFailure(null);
    const access = await actions.workspace({ operation: "open", workspaceId }, controller.signal);
    if (controller.signal.aborted || current !== revision.current) return;
    if (access.status === "error") { finishFailure(access); return; }
    const result = mode === "list" ? await actions.reads.list({ ...applied, ...(after ? { after } : {}) }, controller.signal) : mode === "detail" || mode === "edit" || mode === "activate" ? await actions.reads.detail(cycleId ?? "", controller.signal) : null;
    if (controller.signal.aborted || current !== revision.current) return;
    if (result?.status === "error") { finishFailure(result); return; }
    if ((mode === "list" || mode === "new") && !after) {
      const [clientResult, operatorResult] = await Promise.all([actions.clients(undefined, controller.signal), actions.reads.operators(undefined, controller.signal)]);
      if (controller.signal.aborted || current !== revision.current) return;
      if (clientResult.status === "error") { finishFailure(clientResult); return; }
      if (operatorResult.status === "error") { finishFailure(operatorResult); return; }
      const clientPage = clientResult.page;
      const selectedReference = mode === "new" ? selectedClientId : applied.clientId;
      if (selectedReference && !clientPage.items.some(row => row.id === selectedReference)) {
        const selected = await clientDetailReads(identity.id, workspaceId, selectedReference).client(controller.signal);
        if (controller.signal.aborted || current !== revision.current) return;
        if (selected.status === "success") clientPage.items = [...clientPage.items, selected.client];
        else if (selected.code !== "not_found") { finishFailure(selected); return; }
      }
      setClients(clientPage); setOperators(operatorResult.data);
    }
    if (result?.status === "success" && "items" in result.data) {
      const next = result.data;
      if (after && page?.items.some(old => next.items.some(row => row.id === old.id))) { finishFailure(renewalFailure("invalid_cursor")); return; }
      setPage(previous => ({ items: after && previous ? [...previous.items, ...next.items] : next.items, nextCursor: next.nextCursor }));
    } else if (result?.status === "success" && "cycle" in result.data) { const latest = result.data; setDetail(latest); setEditBase(previous => previous ?? latest); }
    if (access.operation === "open") setWorkspace(access.workspace);
    setBusy(false); setVisible(true); request.current = null;
  }
  function finishFailure(error: DecisionFailure) { setFailure(error); setBusy(false); request.current = null; if (error.retryAfterSeconds) { retryAt.current = Date.now() + error.retryAfterSeconds * 1000; setRemaining(error.retryAfterSeconds); } }
  loadRef.current = () => load();
  useEffect(() => {
    void loadRef.current();
    const hide = () => { request.current?.abort(); ++revision.current; setVisible(false); };
    const visibility = () => { hide(); if (document.visibilityState === "visible") void loadRef.current(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void loadRef.current(); };
    document.addEventListener("visibilitychange", visibility); window.addEventListener("pagehide", hide); window.addEventListener("pageshow", restore);
    return () => { request.current?.abort(); ++revision.current; document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", restore); };
  }, [actions, mode]);
  useEffect(() => { if (!remaining) return; const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))), 1000); return () => window.clearInterval(timer); }, [remaining]);
  useEffect(() => {
    if (mode === "activate" && visible && activatedVersion !== null) document.querySelector<HTMLElement>(".rr-renewal-edit h1")?.focus();
  }, [mode, visible, activatedVersion]);
  async function more(kind: "clients" | "operators") {
    if (busy) return; const controller = new AbortController(); request.current = controller; const current = ++revision.current; setBusy(true); setFailure(null);
    const result = kind === "clients" ? await actions.clients(clients?.nextCursor ?? undefined, controller.signal) : await actions.reads.operators(operators?.nextCursor ?? undefined, controller.signal);
    if (controller.signal.aborted || current !== revision.current) return;
    if (result.status === "error") { setVisible(false); finishFailure(result); return; }
    if ("page" in result) setClients(previous => ({ items: [...new Map([...(previous?.items ?? []), ...result.page.items].map(row => [row.id, row])).values()], nextCursor: result.page.nextCursor }));
    else setOperators(previous => ({ items: [...previous?.items ?? [], ...result.data.items], nextCursor: result.data.nextCursor }));
    request.current = null; setBusy(false);
  }
  function apply(next: RenewalFilters) { setFilters(next); void load(undefined, next); }
  const clientNames = Object.fromEntries([...(clients?.items.map(row => [row.id, row.name]) ?? []), ...(page?.items.map(row => [row.clientId, row.clientName]) ?? [])]);
  const operatorNames = Object.fromEntries([...(operators?.items.map(row => [row.userId, row.label]) ?? []), ...(page?.items.map(row => [row.operatorId, row.operatorLabel ?? "Former or unavailable member"]) ?? [])]);
  const recovery = failure?.code === "unauthenticated" ? "/login" : failure?.code === "email_unverified" ? "/check-email" : failure?.code === "mfa_required" ? identity.mfaEnabled ? "/two-factor" : "/setup-authenticator" : null;
  const create: typeof actions.create = async (input, signal) => { const result = await actions.create(input, signal); if (result.status === "error" && result.code === "workspace_read_only") setReadOnly(true); return result; };
  const revise: typeof actions.revise = async (command, signal) => { const result = await actions.revise(command, signal); if (result.status === "error" && result.code === "workspace_read_only") setReadOnly(true); return result; };
  const activate: typeof actions.activate = async (command, signal) => {
    const result = await actions.activate(command, signal);
    if (result.status === "success") { setActivatedVersion(result.version); void load(); }
    else if (result.code === "workspace_read_only") setReadOnly(true);
    return result;
  };
  const choices = (clients?.nextCursor || operators?.nextCursor) && <section className="rr-renewal-app__options" aria-label="More choices"><p>More clients or team members are available. Load additional choices if yours is missing.</p><div className="rr-workspace-app__actions">{clients?.nextCursor && <button type="button" className="rr-clients__outline-action" disabled={busy} onClick={() => void more("clients")}>Load more client choices</button>}{operators?.nextCursor && <button type="button" className="rr-clients__outline-action" disabled={busy} onClick={() => void more("operators")}>Load more team choices</button>}</div></section>;
  return <div className="rr-workspace-app"><header className="rr-workspace-app__header"><a className="rr-dashboard__brand" href="/workspaces">RenewRelay</a><a className="rr-clients__outline-action" href="/account">Your account</a></header><main id="main-content" className="rr-workspace-app__main">
    <nav aria-label="Workspace navigation" className="rr-workspace-app__actions rr-client-app__nav"><a className="rr-clients__outline-action" href={listHref}>Renewals</a><a className="rr-clients__outline-action" href={`${base}/clients`}>Clients</a><a className="rr-clients__outline-action" href={`${base}/deliveries`}>Deliveries</a>{workspace?.role==="owner"&&<a className="rr-clients__outline-action" href={`${base}/alerts`}>Alerts</a>}<a className="rr-clients__outline-action" href={base}>Workspace overview</a>{mode !== "edit" && mode !== "activate" ? <button className="rr-clients__outline-action" disabled={busy || remaining > 0} onClick={() => { setReadOnly(false); void load(); }}>{remaining ? `Try again in ${remaining}s` : mode === "new" ? "Refresh choices" : "Refresh records"}</button> : null}</nav>
    {busy && <p role="status">Checking access and loading renewal information…</p>}
    {failure && <section className="rr-workspace-app__status"><h1>Renewal information couldn’t be loaded</h1><AuthNotice error>{failure.message}</AuthNotice>{activatedVersion !== null && <AuthNotice>Draft activation was recorded. Retry loading to view the current renewal.</AuthNotice>}<div className="rr-workspace-app__actions"><button className="rr-dashboard__primary" disabled={busy || remaining > 0} onClick={() => void load()}>Retry loading</button>{recovery && <a className="rr-clients__outline-action" href={recovery}>Restore account access</a>}</div></section>}
    <div hidden={!visible}>
      {workspace && <p className="rr-client-app__context">{workspace.name}</p>}
      {readOnly && mode === "list" && <AuthNotice>This workspace currently permits reading only. Changes are unavailable.</AuthNotice>}

      {mode === "list" && page && <RenewalQueue canImport={workspace?.role!=="member"} importHref={`${listHref}/import`} rows={page.items} clientNames={clientNames} operatorNames={operatorNames} status={filters.status ?? "all"} onStatusChange={status => apply({ limit: 25, ...(status === "all" ? {} : { status }) })} canWrite={!readOnly && !busy} newHref={`${listHref}/new`} detailHref={detailHref} nextCursor={page.nextCursor} onLoadMore={!busy && !remaining ? () => void load(page.nextCursor ?? undefined) : undefined} filtered={Object.keys(filters).some(key => key !== "limit")} onClearFilters={() => apply({ limit: 25 })} filters={<QueueFilters choices={choices} applied={filters} clients={Object.fromEntries(clients?.items.map(row => [row.id, row.name]) ?? [])} operators={Object.fromEntries(operators?.items.map(row => [row.userId, row.label]) ?? [])} onApply={apply} />} />}
      {mode === "new" && clients && operators && workspace && <RenewalForm choices={choices} clients={clients.items} operators={operators.items.map(row => ({ ...row, removedAt: null }))} timezone={workspace.timezone} action={create} canWrite={!readOnly} initialClientId={initialClientId} onClientChange={setSelectedClientId} clientsHref={`${base}/clients`} listHref={listHref} detailHref={detailHref} />}
      {mode === "detail" && detail && <RenewalDetails record={detail} clientName={detail.clientName} operatorName={detail.operatorLabel ?? "Former or unavailable member"} connected recordHref={detailHref(detail.cycle.id)} listHref={listHref} canWrite={!readOnly && detail.allowedActions.length > 0} />}
      {(mode === "edit" || mode === "activate") && editBase && <>{detail && detail.cycle.version !== editBase.cycle.version && activatedVersion === null && <AuthNotice>The saved record changed while this form was open. This review still uses its original version; reload the renewal details before starting again.</AuthNotice>}<RenewalEditForm mode={mode === "activate" ? "activate" : "revise"} record={editBase} clientName={editBase.clientName} today={new Intl.DateTimeFormat("en-CA", { timeZone: editBase.cycle.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())} action={mode === "activate" ? activate : revise} canWrite={!readOnly} recordHref={detailHref(editBase.cycle.id)} /></>}
    </div>
  </main></div>;
}
