import {notFound} from "next/navigation";
import {uuid} from "../../../../../../../../../packages/contracts/api";
import {workspaceIdentity} from "../../../../../../../server/workspace-identity";
import {TeamScreen} from "../../../../../../../components/team/team-screen";
export const metadata={title:"Revoke invitation"};
export default async function Page({params}:{params:Promise<{wid:string;invite?:string;user?:string}>}){const identity=await workspaceIdentity(),ids=await params;if(!uuid.safeParse(ids.wid).success||!uuid.safeParse(ids.invite).success)notFound();return <TeamScreen key={`${identity.id}/${ids.wid}/revoke/${ids.invite}`} identity={identity} workspaceId={ids.wid} mode="revoke" target={ids.invite}/>;}
