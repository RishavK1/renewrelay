import { notFound } from "next/navigation";
import { uuid } from "../../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../../server/workspace-identity";
import { RenewalScreen } from "../../../../../components/renewals/renewal-screen";
export const metadata = { title: "Add renewal" };
export default async function Page({ params, searchParams }: { params: Promise<{ wid: string }>; searchParams: Promise<{ client?: string }> }) {
  const identity = await workspaceIdentity();
  const route = await params;
  if (!uuid.safeParse(route.wid).success) notFound();
  const query = await searchParams;
  return <RenewalScreen key={`${identity.id}/${route.wid}`} identity={identity} workspaceId={route.wid} mode="new" initialClientId={uuid.safeParse(query.client).success ? query.client : undefined} />;
}
