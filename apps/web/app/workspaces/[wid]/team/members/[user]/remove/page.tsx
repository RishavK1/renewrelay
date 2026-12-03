import {notFound} from "next/navigation";
import {uuid,userId} from "../../../../../../../../../packages/contracts/api";
import {workspaceIdentity} from "../../../../../../../server/workspace-identity";
import {TeamScreen} from "../../../../../../../components/team/team-screen";
export const metadata={title:"Remove teammate"};
export default async function Page({params}:{params:Promise<{wid:string;invite?:string;user?:string}>}){const identity=await workspaceIdentity(),ids=await params;if(!uuid.safeParse(ids.wid).success||!userId.safeParse(ids.user).success)notFound();return <TeamScreen key={`${identity.id}/${ids.wid}/remove/${ids.user}`} identity={identity} workspaceId={ids.wid} mode="remove" target={ids.user}/>;}
