import { CreateWorkspaceScreen } from "../../components/workspace/create-screen";
import { workspaceIdentity } from "../../server/workspace-identity";
import "../../../../packages/ui/workspace/workspace.css";
export const metadata = { title: "Create workspace" };
export default async function Page() {
  const identity = await workspaceIdentity();
  return <CreateWorkspaceScreen userId={identity.id} />;
}
