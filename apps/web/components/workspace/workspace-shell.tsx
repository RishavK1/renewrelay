"use client";
import { usePathname } from "next/navigation";
import { DashboardShell } from "../../../../packages/ui/dashboard/dashboard-shell";
import type { DashboardWorkspace } from "../../../../packages/ui/dashboard/contracts";

export function WorkspaceShell({ children, workspace, base }: { children: React.ReactNode; workspace: DashboardWorkspace | null; base: string }) {
  const path = usePathname();
  const section = path.slice(base.length).split('/')[1];
  const activeSection = section === 'clients' ? 'Clients' : section === 'team' ? 'Team' : section === 'settings' ? 'Settings' : section === 'alerts' ? 'Alerts' : section === 'deliveries' ? 'Deliveries' : 'Renewals';
  return <DashboardShell workspace={workspace} workspaceBase={base} clientsHref={`${base}/clients`} activeSection={activeSection}>{children}</DashboardShell>;
}
