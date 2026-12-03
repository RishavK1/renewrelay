import {cycleFilter} from "../../../../../../packages/contracts/renewals";
import { notFound } from "next/navigation";
import { uuid } from "../../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../../server/workspace-identity";
import { RenewalScreen } from "../../../../components/renewals/renewal-screen";
export const metadata = { title: "Renewals" };
export default async function Page({ params, searchParams }: { params: Promise<{ wid: string }>; searchParams: Promise<{ client?: string; bucket?:string }> }) {
  const identity = await workspaceIdentity();
  const route = await params;
  if (!uuid.safeParse(route.wid).success) notFound();
  const query = await searchParams;
  const bucket=cycleFilter.shape.bucket.safeParse(query.bucket);
  return <RenewalScreen key={`${identity.id}/${route.wid}/${query.client??""}/${query.bucket??""}`} initialBucket={bucket.success?bucket.data:undefined} identity={identity} workspaceId={route.wid} mode="list" initialClientId={uuid.safeParse(query.client).success ? query.client : undefined} />;
}
