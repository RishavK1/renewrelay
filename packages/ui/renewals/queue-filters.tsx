"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { cycleFilter } from "../../contracts/renewals";
import { AuthField, AuthNotice } from "../auth/auth-fields";
import { NativeSelect } from "../primitives/native-select";
import { renewalStatusLabels } from "./renewal-views";
import type { RenewalFilters } from "./organization-contracts";
export function QueueFilters({ applied, clients, operators, fixedClientId, onApply, choices }: { applied: RenewalFilters; clients: Record<string, string>; operators: Record<string, string>; fixedClientId?: string; onApply: (filters: RenewalFilters) => void; choices?: ReactNode }) {
  const [error, setError] = useState("");
  const [reset, setReset] = useState(0);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget), input: Record<string, string> = {};
    for (const [key, value] of data) if (typeof value === "string" && value.trim()) input[key] = value.trim();
    if (fixedClientId) input.clientId = fixedClientId;
    const parsed = cycleFilter.safeParse(input);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check your filters."); return; }
    setError(""); onApply(parsed.data);
  }
  function select(id: string, label: string, options: Record<string, string>, value?: string) { return <div className="rr-auth__field"><label htmlFor={`filter-${id}`}>{label}</label><NativeSelect id={`filter-${id}`} name={id} defaultValue={value ?? ""}><option value="">All</option>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</NativeSelect></div>; }
  const count = Object.keys(applied).filter(key => key !== "limit" && !(key === "clientId" && fixedClientId)).length;
  const queues = [{ label: "All queues", value: undefined }, { label: "Waiting on client", value: "waiting_on_client" }, { label: "Ready for operator", value: "ready_for_operator" }, { label: "Overdue", value: "overdue" }] as const;
  return <section className="rr-queue-filters" aria-label="Renewal filters"><div className="rr-queue-filters__queues" role="group" aria-label="Work queue">{queues.map(queue => <button key={queue.label} type="button" aria-pressed={applied.bucket === queue.value} onClick={() => { const next = { ...applied, limit: 25 }; delete next.bucket; if (queue.value) next.bucket = queue.value; setError(""); onApply(next); }}>{queue.label}</button>)}{count > 0 && <button type="button" className="rr-queue-filters__clear" onClick={() => { setError(""); setReset(value => value + 1); onApply({ limit: 25, ...(fixedClientId ? { clientId: fixedClientId } : {}) }); }}>Clear all</button>}</div><details className="rr-organization__filters"><summary><SlidersHorizontal size={15} aria-hidden="true" />Filters{count ? <span className="rr-queue-filters__count">{count} applied</span> : null}</summary><form key={`${JSON.stringify(applied)}-${reset}`} className="rr-organization__filter-form" onSubmit={submit} noValidate><div className="rr-organization__filter-grid">
    <AuthField id="filter-provider" name="provider" label="Provider name" defaultValue={applied.provider ?? ""} maxLength={120} placeholder="Exact name, e.g. Cloudflare" />
    {select("status", "Status", renewalStatusLabels, applied.status)}
    {select("bucket", "Work queue", { waiting_on_client: "Waiting on client", ready_for_operator: "Ready for operator", due_soon: "Due within 30 days", overdue: "Overdue", blocked: "Blocked", delivery_failed: "Delivery needs attention" }, applied.bucket)}
    {!fixedClientId && select("clientId", "Client", clients, applied.clientId)}
    {select("operatorId", "Assigned member", operators, applied.operatorId)}
    {select("billingStatus", "Agency invoice status", { not_applicable: "Not applicable", to_invoice: "To invoice", invoiced: "Invoiced" }, applied.billingStatus)}
    <AuthField id="filter-from" name="from" type="date" label="Next action from" defaultValue={applied.from ?? ""} /><AuthField id="filter-through" name="through" type="date" label="Next action through" defaultValue={applied.through ?? ""} />
  </div>{choices}<p className="rr-auth__hint">Provider matches the full name, ignoring case. Archived items are hidden unless a status or agency invoice filter is set.</p>{error && <div ref={errorRef} tabIndex={-1}><AuthNotice error>{error}</AuthNotice></div>}<div className="rr-follow__actions"><button className="rr-dashboard__primary" type="submit">Apply filters</button><button className="rr-clients__outline-action" type="button" onClick={() => { setError(""); setReset(value => value + 1); onApply({ limit: 25, ...(fixedClientId ? { clientId: fixedClientId } : {}) }); }}>Clear filters</button></div></form></details></section>;
}
