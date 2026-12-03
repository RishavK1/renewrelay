import { redirect } from "next/navigation";
import { CreateWorkspaceScreen } from "../../components/workspace/create-screen";
import { workspaceIdentity } from "../../server/workspace-identity";
import "../../../../packages/ui/workspace/workspace.css";
export const metadata = { title: "Create workspace" };
export default async function Page() {
  const identity = await workspaceIdentity();
  if (!identity.mfaEnabled) redirect("/setup-authenticator");
  return <CreateWorkspaceScreen userId={identity.id} />;
}
