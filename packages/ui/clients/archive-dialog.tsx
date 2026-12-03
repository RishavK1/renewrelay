"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { AuthNotice } from "../auth/auth-fields";
import { isUnconfirmedResult } from "../decisions/action-policy";
import type { ClientView, ContactView, ClientRecordAction, ClientRecordCommand, ClientRecordResult } from "./contracts";
export type ArchiveTarget = { client: ClientView; contact?: ContactView };
type Failure = Extract<ClientRecordResult, { status: "error" }>;
export function ClientArchiveDialog({ target, suspended, action, onClose, onSaved }: { target: ArchiveTarget; suspended: boolean; action: ClientRecordAction; onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), request = useRef<AbortController | null>(null), returnTarget = useRef<HTMLElement | null>(null);
  const [confirmed, setConfirmed] = useState(false), [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null), [retryUntil, setRetryUntil] = useState(0), [remaining, setRemaining] = useState(0);
  const record = target.contact ?? target.client;
  const command: ClientRecordCommand = target.contact ? { operation: "contact.archive", clientId: target.client.id, contactId: target.contact.id, input: { expectedVersion: record.version } } : { operation: "client.archive", clientId: target.client.id, input: { expectedVersion: record.version } };
  const blocked = !!failure && ["stale_version", "idempotency_conflict", "workspace_read_only", "archived", "forbidden", "unauthenticated", "mfa_required", "email_unverified", "workspace_deleting", "not_found", "client_has_renewals"].includes(failure.code);
  const locked = pending || uncertain;
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const element = dialog.current;
    if (suspended) { element?.close(); return; }
    if (element && !element.open) { returnTarget.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; element.showModal(); element.querySelector<HTMLElement>("h2")?.focus(); }
  }, [suspended]);
  useEffect(() => { if (suspended) return; const previous = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = previous; }; }, [suspended]);
  useEffect(() => { if (!locked) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [locked]);
  useEffect(() => { if (!retryUntil) return; const sync = () => setRemaining(Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000))); sync(); const timer = window.setInterval(sync, 1000); return () => window.clearInterval(timer); }, [retryUntil]);
  function close() { if (!request.current && !uncertain) dialog.current?.close(); }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!confirmed || request.current || blocked || remaining) return;
    const controller = new AbortController(); request.current = controller; setPending(true); setFailure(null);
    try {
      const result = await action(command, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === "success") { setUncertain(false); onSaved(); }
      else { setFailure(result); setUncertain(isUnconfirmedResult(result.code)); if (result.retryAfterSeconds) setRetryUntil(Date.now() + result.retryAfterSeconds * 1000); }
    } catch { if (!controller.signal.aborted) { setUncertain(true); setFailure({ status: "error", code: "connection_error", message: "The result couldn’t be confirmed. Retry this same archive request before leaving." }); } }
    finally { if (!controller.signal.aborted) { request.current = null; setPending(false); } }
  }
  return <dialog ref={dialog} className="rr-client-dialog" aria-labelledby="client-archive-title" aria-describedby="client-archive-description" onCancel={event => { if (locked) event.preventDefault(); }} onClose={() => { if (suspended) return; onClose(); window.requestAnimationFrame(() => { if (returnTarget.current?.isConnected) returnTarget.current.focus(); }); }} onClick={event => { if (event.target !== event.currentTarget) return; const b = event.currentTarget.getBoundingClientRect(); if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) close(); }}>
    <button className="rr-client-dialog__close rr-dashboard__icon-button" aria-label="Close archive confirmation" disabled={locked} onClick={close}><X size={20} aria-hidden="true" /></button>
    <p className="rr-client-dialog__workspace">{record.name}</p><h2 id="client-archive-title" tabIndex={-1}>Archive {target.contact ? "contact" : "client"}?</h2>
    <p id="client-archive-description">{target.contact ? "Their current decision access for open renewals will be revoked. Their details will remain visible as archived." : "All active contacts for this client will be archived. A client with active renewal items cannot be archived."} This cannot be undone here.</p>
    <form onSubmit={submit} aria-busy={pending}>
      <label className="rr-client-app__confirmation"><input type="checkbox" checked={confirmed} disabled={locked || blocked} onChange={event => setConfirmed(event.target.checked)} /><span>I understand and want to archive {record.name}.</span></label>
      {failure && <AuthNotice error>{failure.message}{failure.recovery && <a className="rr-auth__notice-link" href={failure.recovery}>Restore account access</a>}</AuthNotice>}
      <div className="rr-client-dialog__actions"><button type="button" className="rr-client-dialog__cancel" disabled={locked} onClick={close}>Cancel</button><button className="rr-client-dialog__submit" disabled={!confirmed || pending || blocked || remaining > 0}>{pending ? "Archiving…" : remaining ? `Try again in ${remaining}s` : uncertain ? "Retry archive" : `Archive ${target.contact ? "contact" : "client"}`}</button></div>
    </form>
  </dialog>;
}
