import { notFound } from "next/navigation";
import { uuid } from "../../../../../packages/contracts/api";
import { WorkspaceScreen } from "../../../components/workspace/workspace-screen";
import { workspaceIdentity } from "../../../server/workspace-identity";
export const metadata = { title: "Workspace access" };
export default async function Page({ params }: { params: Promise<{ wid: string }> }) {
  const identity = await workspaceIdentity();
  const { wid } = await params;
  if (!uuid.safeParse(wid).success) notFound();
  return <WorkspaceScreen identity={identity} workspaceId={wid} />;
}
