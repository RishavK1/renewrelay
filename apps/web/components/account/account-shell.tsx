"use client";
import { usePathname } from "next/navigation";
import { DashboardShell } from "../../../../packages/ui/dashboard/dashboard-shell";

export function AccountShell({ children, name, email }: { children: React.ReactNode; name: string; email: string }) {
  const path = usePathname();
  const section = path === '/account/sessions' ? 'Sessions' : path === '/account/security' ? 'Security activity' : path === '/account/export' ? 'Data export' : path === '/account/delete' ? 'Deletion' : 'Overview';
  return <DashboardShell workspace={null} personal={{ name, email, section }}>{children}</DashboardShell>;
}
