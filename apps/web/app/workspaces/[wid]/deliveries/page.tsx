import {notFound} from "next/navigation";
import {uuid} from "../../../../../../packages/contracts/api";
import {workspaceIdentity} from "../../../../server/workspace-identity";
import {TrackingApp} from "../../../../components/tracking/tracking-screen";
import "../../../../../../packages/ui/tracking/tracking.css";
import "../../../../../../packages/ui/clients/clients.css";
import "../../../../../../packages/ui/tracking/tracking-workspace.css";
export const metadata={title:"Delivery tracking"};
export default async function Page({params}:{params:Promise<{wid:string}>}){const identity=await workspaceIdentity(),{wid}=await params;if(!uuid.safeParse(wid).success)notFound();return <TrackingApp key={`${identity.id}/${wid}`} identity={identity} workspaceId={wid} mode="deliveries"/>;}
