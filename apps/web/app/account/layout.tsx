import "../../../../packages/ui/dashboard/dashboard.css";
import "../../../../packages/ui/clients/client-management.css";
import "../../../../packages/ui/renewals/follow-through.css";
import "../../../../packages/ui/renewals/renewal-edit.css";
import "../../../../packages/ui/settings/settings.css";
import "../../../../packages/ui/account/account.css";
import "../../components/workspace/workspace-app.css";
import { redirect } from "next/navigation";
import { currentAuthSession, sessionDestination } from "../../server/auth-session";
import { AccountShell } from "../../components/account/account-shell";
export default async function Layout({children}:{children:React.ReactNode}){
  const session=await currentAuthSession();
  if(!session||sessionDestination(session)!=='/workspaces')redirect(sessionDestination(session));
  return <AccountShell name={session.user.name} email={session.user.email}>{children}</AccountShell>;
}
