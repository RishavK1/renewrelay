"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthNotice } from "../../../../packages/ui/auth/auth-fields";
import { RenewalEditForm } from "../../../../packages/ui/renewals/renewal-edit-form";
import { FollowThroughForm } from "../../../../packages/ui/renewals/follow-through-form";
import { OrganizationForm } from "../../../../packages/ui/renewals/organization-form";
import { RenewalHistory } from "../../../../packages/ui/renewals/renewal-history";
import type { RenewalHistoryRow } from "../../../../packages/ui/renewals/organization-contracts";
import type { DecisionFailure } from "../../../../packages/ui/decisions/contracts";
import type { WorkspaceView } from "../../../../packages/ui/workspace/contracts";
import { workspaceAction } from "../workspace/workspace-action";
import { renewalReads, renewalFailure, type RenewalDetail, type OperatorPage } from "./renewal-action";
import { workflowActions } from "./workflow-action";
import {DecisionRequestForm,StaffDecisionResponses} from "../../../../packages/ui/decisions/staff-views";
import {clientDetailReads,type ContactPage} from "../clients/record-action";
import {decisionStaffActions,type ResponsePage} from "../decisions/staff-action";
import { ReadinessForm } from "./readiness-form";
export type WorkflowMode = "assignment" | "record-offline" | "ready" | "blocker" | "clear-blocker" | "follow-through" | "billing" | "withdraw" | "archive" | "history" | "request" | "responses" | "resolve" | "correct";
export function WorkflowScreen({ identity, workspaceId, cycleId, mode, responseId }: { identity: { id: string; mfaEnabled: boolean }; workspaceId: string; cycleId: string; mode: WorkflowMode; responseId?:string }) {
  const base = `/workspaces/${workspaceId}`, list = `${base}/renewals`, href = `${list}/${cycleId}`;
  const reads = useMemo(() => renewalReads(identity.id, workspaceId), [identity.id, workspaceId]), access = useMemo(() => workspaceAction(identity.id), [identity.id]);
  const [workspace, setWorkspace] = useState<WorkspaceView | null>(null), [latest, setLatest] = useState<RenewalDetail | null>(null), [snapshot, setSnapshot] = useState<RenewalDetail | null>(null);
  const [contacts,setContacts]=useState<ContactPage>({items:[],nextCursor:null}),[responses,setResponses]=useState<ResponsePage>({items:[],nextCursor:null});
  const [response,setResponse]=useState<ResponsePage["items"][number]|undefined>();
  const decisions=useMemo(()=>decisionStaffActions(identity.id,workspaceId,cycleId,responseId),[identity.id,workspaceId,cycleId,responseId]);
  const [successor,setSuccessor]=useState<RenewalDetail|null>(null),[originalSuccessor,setOriginalSuccessor]=useState<RenewalDetail|null|undefined>(undefined);
  const [active, setActive] = useState<RenewalDetail | null | undefined>(undefined), [originalActive, setOriginalActive] = useState<RenewalDetail | null | undefined>(undefined);
  const [operators, setOperators] = useState<OperatorPage>({ items: [], nextCursor: null }), [history, setHistory] = useState<{ items: RenewalHistoryRow[]; nextCursor: string | null }>({ items: [], nextCursor: null });
  const [visible, setVisible] = useState(false), [busy, setBusy] = useState(false), [failure, setFailure] = useState<DecisionFailure | null>(null), [readOnly, setReadOnly] = useState(false), [saved, setSaved] = useState(false), [uncertain, setUncertain] = useState(false), [remaining, setRemaining] = useState(0);
  const controller = useRef<AbortController | null>(null), revision = useRef(0), retryAt = useRef(0), loadRef = useRef<() => Promise<void>>(async () => {});
  const actions = useMemo(() => workflowActions(identity.id, workspaceId, cycleId, snapshot?.item.id ?? ""), [identity.id, workspaceId, cycleId, snapshot?.item.id]);
  function fail(error: DecisionFailure) { setFailure(error); setBusy(false); if (error.retryAfterSeconds) { retryAt.current = Date.now() + error.retryAfterSeconds * 1000; setRemaining(error.retryAfterSeconds); } }
  async function load() {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const version = ++revision.current;
    setVisible(false); setBusy(true); setFailure(null);
    const allowed = await access({ operation: "open", workspaceId }, abort.signal);
    if (abort.signal.aborted || version !== revision.current) return;
    if (allowed.status === "error") { fail(allowed); return; }
    const result = await reads.detail(cycleId, abort.signal);
    if (abort.signal.aborted || version !== revision.current) return;
    if (result.status === "error") { fail(result); return; }
    const record = result.data;
    let current: RenewalDetail | null | undefined;
    if(mode==="request"){
      const result=await clientDetailReads(identity.id,workspaceId,record.item.clientId).contacts(undefined,abort.signal);
      if(abort.signal.aborted||version!==revision.current)return;if(result.status==="error"){fail(result);return;}setContacts(result.page);
    }
    if(mode==="responses"||mode==="resolve"){
      const result=mode==="resolve"?await decisions.response(responseId??"",abort.signal):await decisions.responses(undefined,abort.signal);
      if(abort.signal.aborted||version!==revision.current)return;if(result.status==="error"){fail(result);return;}if(mode==="resolve")setResponse(old=>old??result.data.items[0]);else setResponses(result.data);
    }
    if (mode === "assignment" || mode === "archive" || mode === "correct") {
      const pages = await Promise.all((["draft", "open", "ready"] as const).map(status => reads.list({ limit: 25, itemId: record.item.id, status }, abort.signal)));
      if (abort.signal.aborted || version !== revision.current) return;
      const error = pages.find(p => p.status === "error"); if (error?.status === "error") { fail(error); return; }
      const rows = pages.flatMap(p => p.status === "success" ? p.data.items : []);
      if (rows.length > 1 || pages.some(p => p.status === "success" && p.data.nextCursor)) { fail(renewalFailure("temporarily_unavailable")); return; }
      current = null;
      if (rows[0]) { const found = await reads.detail(rows[0].id, abort.signal); if (abort.signal.aborted || version !== revision.current) return; if (found.status === "error") { fail(found); return; } if (found.data.item.id !== record.item.id) { fail(renewalFailure("temporarily_unavailable")); return; } current = found.data; }
      if(mode==="correct"){const next=current&&current.cycle.sequence===record.cycle.sequence+1?current:null;setSuccessor(next);setOriginalSuccessor(old=>old===undefined?next:old);}
    }
    if (mode === "assignment" || mode === "history") {
      const page = await reads.operators(undefined, abort.signal); if (abort.signal.aborted || version !== revision.current) return; if (page.status === "error") { fail(page); return; } setOperators(page.data);
    }
    if (mode === "history") { const events = await reads.history(cycleId, undefined, abort.signal); if (abort.signal.aborted || version !== revision.current) return; if (events.status === "error") { fail(events); return; } setHistory(events.data); }
    if (allowed.operation === "open") setWorkspace(allowed.workspace);
    setLatest(record); setSnapshot(old => old ?? record); setActive(current); setOriginalActive(old => old === undefined ? current : old);
    setReadOnly(record.allowedActions.length === 0); setBusy(false); setVisible(true);
  }
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
    const hide = () => { controller.current?.abort(); ++revision.current; setVisible(false); };
    const resume = () => { hide(); if (document.visibilityState === "visible") void loadRef.current(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void loadRef.current(); };
    document.addEventListener("visibilitychange", resume); window.addEventListener("pagehide", hide); window.addEventListener("pageshow", restore);
    return () => { hide(); document.removeEventListener("visibilitychange", resume); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", restore); };
  }, [reads, access, mode, decisions]);
  useEffect(() => { if (!remaining) return; const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((retryAt.current - Date.now()) / 1000))), 1000); return () => window.clearInterval(timer); }, [remaining]);
  useEffect(() => { if (saved && visible) document.querySelector<HTMLElement>(".rr-follow h1")?.focus(); }, [saved, visible]);
  async function more(kind: "operators" | "history" | "contacts" | "responses") {
    if (busy || remaining) return; const abort = new AbortController(); controller.current = abort; const version = ++revision.current; setBusy(true);
    if(kind==="contacts"||kind==="responses"){
      const result=kind==="contacts"?await clientDetailReads(identity.id,workspaceId,snapshot?.item.clientId??"").contacts(contacts.nextCursor??undefined,abort.signal):await decisions.responses(responses.nextCursor??undefined,abort.signal);
      if(abort.signal.aborted||version!==revision.current)return;if(result.status==="error"){setVisible(false);fail(result);return;}
      if("page" in result)setContacts(old=>({items:[...new Map([...old.items,...result.page.items].map(row=>[row.id,row])).values()],nextCursor:result.page.nextCursor}));
      else {const page=result.data;if(page.items.some(row=>responses.items.some(old=>old.id===row.id))){setVisible(false);fail(renewalFailure("invalid_cursor"));return;}setResponses(old=>({items:[...old.items,...page.items],nextCursor:page.nextCursor}));}setBusy(false);return;
    }
    const result = kind === "operators" ? await reads.operators(operators.nextCursor ?? undefined, abort.signal) : await reads.history(cycleId, history.nextCursor ?? undefined, abort.signal);
    if (abort.signal.aborted || version !== revision.current) return;
    if (result.status === "error") { setVisible(false); fail(result); return; }
    if (kind === "operators") { const page = result.data as OperatorPage; if (page.items.some(row => operators.items.some(old => old.userId === row.userId))) { setVisible(false); fail(renewalFailure("invalid_cursor")); return; } setOperators(old => ({ items: [...old.items, ...page.items], nextCursor: page.nextCursor })); }
    else { const page = result.data as typeof history; if (page.items.some(row => history.items.some(old => old.id === row.id))) { setVisible(false); fail(renewalFailure("invalid_cursor")); return; } setHistory(old => ({ items: [...old.items, ...page.items], nextCursor: page.nextCursor })); }
    setBusy(false);
  }
  function wrap<A extends (command: never, signal: AbortSignal) => Promise<{ status: string; code?: string }>>(action: A): A {
    return (async (command: never, signal: AbortSignal) => { const result = await action(command, signal); if (result.status === "success") { setUncertain(false); setSaved(true); void loadRef.current(); } else { setUncertain(["connection_error", "session_unconfirmed", "temporarily_unavailable"].includes(result.code ?? "")); if (result.code === "workspace_read_only") setReadOnly(true); } return result; }) as A;
  }
  const changed = !!snapshot && !!latest && (snapshot.cycle.version !== latest.cycle.version || snapshot.item.version !== latest.item.version || (mode === "archive" || mode === "assignment") && (originalActive?.cycle.id !== active?.cycle.id || originalActive?.cycle.version !== active?.cycle.version) || mode === "correct" && (originalSuccessor?.cycle.id !== successor?.cycle.id || originalSuccessor?.cycle.version !== successor?.cycle.version || originalSuccessor?.hasOutstandingRequests !== successor?.hasOutstandingRequests));
  const unavailableReason = changed && !saved && !uncertain && !readOnly ? "This record changed. Return to its current details before starting again." : undefined;
  const writable = !readOnly && (!changed || saved || uncertain);
  const recovery = failure?.code === "unauthenticated" ? "/login" : failure?.code === "email_unverified" ? "/check-email" : failure?.code === "mfa_required" ? identity.mfaEnabled ? "/two-factor" : "/setup-authenticator" : null;
  const options = operators.nextCursor && <div className="rr-renewal-app__options"><p>More team members are available.</p><button type="button" className="rr-clients__outline-action" disabled={busy} onClick={() => void more("operators")}>Load more team choices</button></div>;
  return <div className="rr-workspace-app"><header className="rr-workspace-app__header"><a className="rr-dashboard__brand" href="/workspaces">RenewRelay</a><a className="rr-clients__outline-action" href="/account">Your account</a></header><main id="main-content" className="rr-workspace-app__main"><nav className="rr-workspace-app__actions rr-client-app__nav" aria-label="Workspace navigation"><a className="rr-clients__outline-action" href={list}>Renewals</a><a className="rr-clients__outline-action" href={`${base}/clients`}>Clients</a><a className="rr-clients__outline-action" href={`${base}/deliveries`}>Deliveries</a>{workspace?.role==="owner"&&<a className="rr-clients__outline-action" href={`${base}/alerts`}>Alerts</a>}<a className="rr-clients__outline-action" href={base}>Workspace overview</a>{(mode === "history" || mode === "responses") && <button type="button" className="rr-clients__outline-action" disabled={busy || remaining > 0} onClick={() => void load()}>{mode==="responses"?"Refresh responses":"Refresh activity"}</button>}</nav>
    {busy && <p role="status">Checking access and loading renewal information…</p>}
    {failure && <section className="rr-workspace-app__status"><h1>Renewal information couldn’t be loaded</h1><AuthNotice error>{failure.message}</AuthNotice>{saved && <AuthNotice>Your update was recorded. Retry loading to view the current record; this will not submit the update again.</AuthNotice>}<div className="rr-workspace-app__actions"><button type="button" className="rr-dashboard__primary" disabled={busy || remaining > 0} onClick={() => void load()}>{remaining ? `Try again in ${remaining}s` : "Retry loading"}</button>{recovery && <a className="rr-clients__outline-action" href={recovery}>Restore account access</a>}</div></section>}
    <div hidden={!visible}>{workspace && <p className="rr-client-app__context">{workspace.name}</p>}{changed && !saved && <AuthNotice>{uncertain ? "The saved record changed while the result was unconfirmed. Retry the original update to confirm its result before starting another change." : "The record changed while this form was open. Return to its current details before starting again."}</AuthNotice>}
      {snapshot&&mode==="request"&&<DecisionRequestForm record={snapshot} contacts={contacts.items} canIssue={writable&&snapshot.allowedActions.includes("issue")} action={wrap(decisions.issue)} recordHref={href} clientHref={`${base}/clients/${snapshot.item.clientId}`} choices={contacts.nextCursor&&<div className="rr-renewal-app__options"><p>More client contacts are available.</p><button type="button" className="rr-clients__outline-action" disabled={busy} onClick={()=>void more("contacts")}>Load more contact choices</button></div>}/>}
      {latest&&mode==="responses"&&<StaffDecisionResponses cycleId={cycleId} responses={responses.items} recordHref={href} canResolve={!readOnly} nextCursor={responses.nextCursor} onLoadMore={!busy&&!remaining?()=>void more("responses"):undefined}/>}
      {snapshot&&mode==="resolve"&&response&&<FollowThroughForm mode="resolve-question" record={snapshot} response={response} canWrite={writable} unavailableReason={unavailableReason} today={today(snapshot.cycle.timezone)} clientName={snapshot.clientName} recordHref={href} action={wrap(decisions.resolve)}/>}
      {snapshot && mode === "record-offline" && <RenewalEditForm mode="record-offline" record={snapshot} clientName={snapshot.clientName} today={today(snapshot.cycle.timezone)} canWrite={writable} unavailableReason={unavailableReason} recordHref={href} action={wrap(actions.edit)} />}
      {snapshot && (mode === "ready" || mode === "blocker") && <ReadinessForm mode={mode} record={snapshot} canWrite={writable} recordHref={href} action={wrap(actions.readiness)} />}
      {snapshot && (mode === "follow-through" || mode === "billing" || mode === "clear-blocker") && <FollowThroughForm mode={mode === "follow-through" ? "complete" : mode} record={snapshot} canWrite={writable} unavailableReason={unavailableReason} today={today(snapshot.cycle.timezone)} clientName={snapshot.clientName} recordHref={href} detailHref={id => `${list}/${id}`} continueHref={mode === "clear-blocker" ? `${href}/follow-through` : `${href}/billing`} action={wrap(actions.follow)} />}
      {snapshot && (mode === "assignment" || mode === "withdraw" || mode === "archive" || mode === "correct") && <OrganizationForm mode={mode} record={snapshot} activeCycle={originalActive} successor={originalSuccessor} successorHasRequests={originalSuccessor?.hasOutstandingRequests} operators={operators.items.map(row => ({ ...row, removedAt: null }))} directoryAvailable={mode === "assignment"} choices={options} canWrite={writable} unavailableReason={unavailableReason} recordHref={href} action={wrap(actions.organization)} />}
      {latest && mode === "history" && <RenewalHistory cycleId={cycleId} service={latest.cycle.service} rows={history.items} actorNames={Object.fromEntries(operators.items.map(row => [row.userId, row.label]))} nextCursor={history.nextCursor} onLoadMore={!busy && !remaining ? () => void more("history") : undefined} recordHref={href} />}
    </div></main></div>;
}
function today(timezone: string) { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
