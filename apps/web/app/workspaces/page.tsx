import "../../../../packages/ui/workspace/workspace-picker.css";
import { WorkspaceScreen } from "../../components/workspace/workspace-screen";
import { workspaceIdentity } from "../../server/workspace-identity";
export const metadata = { title: "Your workspaces" };
export default async function Page() { return <WorkspaceScreen identity={await workspaceIdentity()} />; }
