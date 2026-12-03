import "server-only";
import { redirect } from "next/navigation";
import { currentAuthSession, sessionDestination } from "./auth-session";
export async function workspaceIdentity() {
  const session = await currentAuthSession();
  const destination = sessionDestination(session);
  if (!session || destination !== "/auth-complete") redirect(destination);
  return { id: session.user.id, mfaEnabled: !!session.user.twoFactorEnabled };
}
