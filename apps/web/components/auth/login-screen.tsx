"use client";
import { AuthShell } from "../../../../packages/ui/auth/auth-shell";
import { CredentialsForm } from "../../../../packages/ui/auth/auth-forms";
import type { AuthScreen } from "../../../../packages/ui/auth/contracts";
import { loginAction } from "./login-action";
import {GoogleSignIn} from "./google-sign-in";
import {AuthNotice} from "../../../../packages/ui/auth/auth-fields";

function navigate(_next: AuthScreen) {
  // Full navigation discards stale client-router identity payloads on sign-in.
  window.location.assign("/workspaces");
}
export function LoginScreen({providerOrigin,oauthFailed=false}:{providerOrigin?:string;oauthFailed?:boolean}) {
  return <AuthShell screen="login">{oauthFailed&&<AuthNotice error>Google sign-in wasn’t completed. Try again or use email and password.</AuthNotice>}<CredentialsForm mode="login" action={loginAction} onNavigate={navigate} provider={providerOrigin?<GoogleSignIn providerOrigin={providerOrigin}/>:undefined}/></AuthShell>;
}
