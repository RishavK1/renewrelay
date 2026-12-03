import { notFound } from "next/navigation";
import { uuid } from "../../../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../../../server/workspace-identity";
import { WorkflowScreen } from "../../../../../../components/renewals/workflow-screen";
export const metadata = { title: "Record offline instruction" };
export default async function Page({ params }: { params: Promise<{ wid: string; cycle: string }> }) {
  const identity = await workspaceIdentity(), route = await params;
  if (!uuid.safeParse(route.wid).success || !uuid.safeParse(route.cycle).success) notFound();
  return <WorkflowScreen key={`${identity.id}/${route.wid}/${route.cycle}/record-offline`} identity={identity} workspaceId={route.wid} cycleId={route.cycle} mode="record-offline" />;
}
