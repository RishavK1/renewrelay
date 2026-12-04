import { redirect } from "next/navigation";
import { currentAuthSession, sessionDestination } from "../../server/auth-session";
export default async function Page() { redirect(sessionDestination(await currentAuthSession())); }
