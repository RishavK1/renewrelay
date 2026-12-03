import {currentAuthSession} from "../../server/auth-session";
import {AcceptInvitationScreen} from "../../components/team/accept-screen";
import "../../../../packages/ui/team/team.css";
export const metadata={title:"Accept team invitation"};
export default async function Page(){const session=await currentAuthSession();return <AcceptInvitationScreen account={session?{id:session.user.id,email:session.user.email,emailVerified:session.user.emailVerified,mfaRequired:!!session.user.twoFactorEnabled,mfaVerified:!!session.session.mfaVerifiedAt}:null}/>;}
