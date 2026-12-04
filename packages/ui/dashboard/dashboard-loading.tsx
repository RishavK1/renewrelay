/** Initial loads occupy the content panel; updates never replace existing controls. */
export function DashboardLoading({ label = "Loading page", initial = true }: { label?: string; initial?: boolean }) {
  return <div className={`rr-dashboard-loading${initial ? "" : " rr-dashboard-loading--updating"}`} role="status" aria-live="polite"><span className="rr-dashboard-loading__spinner" aria-hidden="true" /><span>{initial ? label : "Updating…"}</span></div>;
}
