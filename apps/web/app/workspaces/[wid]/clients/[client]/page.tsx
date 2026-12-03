import { notFound } from "next/navigation";
import { uuid } from "../../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../../server/workspace-identity";
import { ClientDetailScreen } from "../../../../../components/clients/client-detail-screen";
import "../../../../../../../packages/ui/clients/clients.css";
export const metadata = { title: "Client details" };
export default async function Page({ params }: { params: Promise<{ wid: string; client: string }> }) {
  const identity = await workspaceIdentity();
  const { wid, client } = await params;
  if (!uuid.safeParse(wid).success || !uuid.safeParse(client).success) notFound();
  return <ClientDetailScreen key={`${identity.id}/${wid}/${client}`} identity={identity} workspaceId={wid} clientId={client} />;
}
