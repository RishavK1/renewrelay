import { redirect } from "next/navigation";
import { LoginScreen } from "../../components/auth/login-screen";
import { currentAuthSession, sessionDestination } from "../../server/auth-session";
import {runtime} from "../../server/runtime";
export const metadata = { title: "Log in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ reauth?: string;oauth?:string }> }) {
  const session = await currentAuthSession();
  const query=await searchParams;
  if (session && query.reauth !== "1"&&query.oauth!=='failed') redirect(sessionDestination(session));
  const provider=runtime().hosted;
  return <LoginScreen providerOrigin={provider?.google?provider.url:undefined} oauthFailed={query.oauth==='failed'}/>;
}
