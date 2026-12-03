import {notFound} from "next/navigation";
import {uuid} from "../../../../../../../../../../packages/contracts/api";
import {workspaceIdentity} from "../../../../../../../../server/workspace-identity";
import {WorkflowScreen} from "../../../../../../../../components/renewals/workflow-screen";
export const metadata={title:"Resolve client question"};
export default async function Page({params}:{params:Promise<{wid:string;cycle:string;response:string}>}){
 const identity=await workspaceIdentity(),route=await params;
 if(!uuid.safeParse(route.wid).success||!uuid.safeParse(route.cycle).success||!uuid.safeParse(route.response).success)notFound();
 return <WorkflowScreen key={`${identity.id}/${route.wid}/${route.cycle}/${route.response}`} identity={identity} workspaceId={route.wid} cycleId={route.cycle} responseId={route.response} mode="resolve"/>;
}
