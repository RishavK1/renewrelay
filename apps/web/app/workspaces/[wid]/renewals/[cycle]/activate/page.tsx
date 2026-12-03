import { notFound } from "next/navigation";
import { uuid } from "../../../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../../../server/workspace-identity";
import { RenewalScreen } from "../../../../../../components/renewals/renewal-screen";
export const metadata = { title: "Activate draft" };
export default async function Page({ params }: { params: Promise<{ wid: string; cycle: string }> }) {
  const identity = await workspaceIdentity();
  const route = await params;
  if (!uuid.safeParse(route.wid).success || !uuid.safeParse(route.cycle).success) notFound();

  return <RenewalScreen key={`${identity.id}/${route.wid}/${route.cycle}/activate`} identity={identity} workspaceId={route.wid} mode="activate" cycleId={route.cycle} />;
}
