import "../../../../../../../../../../packages/ui/tracking/tracking-workspace.css";
import {notFound} from "next/navigation";
import {uuid} from "../../../../../../../../../../packages/contracts/api";
import {workspaceIdentity} from "../../../../../../../../server/workspace-identity";
import {ResendApp} from "../../../../../../../../components/tracking/resend-screen";
export const metadata={title:"Resend decision request"};
export default async function Page({params}:{params:Promise<{wid:string;cycle:string;request:string}>}){const identity=await workspaceIdentity(),ids=await params;if(!uuid.safeParse(ids.wid).success||!uuid.safeParse(ids.cycle).success||!uuid.safeParse(ids.request).success)notFound();return <ResendApp key={`${identity.id}/${ids.wid}/${ids.cycle}/${ids.request}`} identity={identity} workspaceId={ids.wid} cycleId={ids.cycle} requestId={ids.request}/>;}
