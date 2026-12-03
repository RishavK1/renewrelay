import {SettingsScreen} from "../../../../../../components/settings/settings-screen";
import {workspaceIdentity} from "../../../../../../server/workspace-identity";
import {uuid} from "../../../../../../../../packages/contracts/api";
import {notFound} from "next/navigation";
export const metadata={title:"Workspace settings"};
export default async function Page({params}:{params:Promise<{wid:string}>}){const identity=await workspaceIdentity(),{wid}=await params;if(!uuid.safeParse(wid).success)notFound();return <SettingsScreen key={`${identity.id}/${wid}`} identity={identity.id} workspaceId={wid} mode="catch-up"/>;}
