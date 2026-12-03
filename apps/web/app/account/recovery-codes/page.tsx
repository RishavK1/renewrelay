import {AccountScreen} from "../../../components/account/account-screen";
import {workspaceIdentity} from "../../../server/workspace-identity";
export const metadata={title:"Your account"};
export default async function Page(){const identity=await workspaceIdentity();return <AccountScreen key={identity.id} identity={identity.id} mode="recovery-codes"/>;}
