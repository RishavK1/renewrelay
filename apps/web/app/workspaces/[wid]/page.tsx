import { notFound, redirect } from "next/navigation";
import { uuid } from "../../../../../packages/contracts/api";
import { workspaceIdentity } from "../../../server/workspace-identity";
export const metadata = { title: "Renewals" };
export default async function Page({ params }: { params: Promise<{ wid: string }> }) {
  await workspaceIdentity();
  const { wid } = await params;
  if (!uuid.safeParse(wid).success) notFound();
  redirect(`/workspaces/${wid}/renewals`);
}
