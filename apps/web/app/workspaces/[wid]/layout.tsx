import { notFound, redirect } from "next/navigation";
import { currentAuthSession, sessionDestination } from "../../../server/auth-session";
import { runtime } from "../../../server/runtime";
import { uuid } from "../../../../../packages/contracts/api";
import { getWorkspace } from "../../../../../packages/domain/workspaces";
import { DomainError } from "../../../../../packages/domain/errors";
import type { DashboardWorkspace } from "../../../../../packages/ui/dashboard/contracts";
import { WorkspaceShell } from "../../../components/workspace/workspace-shell";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ wid: string }> }) {
  const session = await currentAuthSession();
  if (!session || sessionDestination(session) !== '/workspaces') redirect(sessionDestination(session));
  const { wid } = await params;
  if (!uuid.safeParse(wid).success) notFound();
  let workspace: DashboardWorkspace | null = null;
  try {
    const record = await getWorkspace(runtime().db, { id: session.user.id, email: session.user.email, authenticatedAt: session.session.createdAt }, wid);
    workspace = { id: record.id, name: record.name, timezone: record.timezone, role: record.role };
  } catch (error) {
    // The existing screen owns denied/deleting/retry states. Never invent a role
    // or reveal workspace metadata if the server could not confirm membership.
    if (!(error instanceof DomainError)) throw error;
  }
  return <WorkspaceShell workspace={workspace} base={`/workspaces/${wid}`}>{children}</WorkspaceShell>;
}
