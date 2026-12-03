import { notFound } from "next/navigation";
import { uuid } from "../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../server/workspace-identity";
import { ClientsScreen } from "../../../../components/clients/clients-screen";
import "../../../../../../packages/ui/clients/clients.css";
export const metadata = { title: "Clients" };
export default async function Page({ params }: { params: Promise<{ wid: string }> }) {
  const identity = await workspaceIdentity();
  const { wid } = await params;
  if (!uuid.safeParse(wid).success) notFound();
  return <ClientsScreen key={`${identity.id}/${wid}`} identity={identity} workspaceId={wid} />;
}
