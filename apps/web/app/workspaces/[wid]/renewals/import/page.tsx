import {ImportScreen} from "../../../../../components/imports/import-screen";
import {workspaceIdentity} from "../../../../../server/workspace-identity";
import {uuid} from "../../../../../../../packages/contracts/api";
import {notFound} from "next/navigation";
export const metadata={title:"Import renewals"};
export default async function Page({params}:{params:Promise<{wid:string}>}){const identity=await workspaceIdentity(),{wid}=await params;if(!uuid.safeParse(wid).success)notFound();return <ImportScreen key={`${identity.id}/${wid}`} identity={identity.id} workspaceId={wid}/>;}
