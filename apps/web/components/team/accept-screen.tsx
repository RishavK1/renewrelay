"use client";
import {useEffect,useMemo,useState} from "react";
import {AcceptTeamInvitation} from "../../../../packages/ui/team/accept-invitation";
import {AuthShell} from "../../../../packages/ui/auth/auth-shell";
import {AuthField,AuthHeading} from "../../../../packages/ui/auth/auth-fields";
import {acceptInvitation} from "../../../../packages/contracts/api";
import {invitationAcceptAction} from "./team-action";
type Account={id:string;email:string;emailVerified:boolean;mfaRequired:boolean;mfaVerified:boolean};
export function AcceptInvitationScreen({account}:{account:Account|null}){
 const [token,setToken]=useState<string|null>(null),[input,setInput]=useState(''),[error,setError]=useState('');
 useEffect(()=>{const capture=()=>{const value=location.hash.slice(1);if(acceptInvitation.safeParse({token:value}).success){history.replaceState(null,'',location.pathname);setToken(value);}};capture();const clear=()=>{setToken(null);setInput('');};window.addEventListener('hashchange',capture);window.addEventListener('pagehide',clear);return()=>{window.removeEventListener('hashchange',capture);window.removeEventListener('pagehide',clear);};},[]);
 const action=useMemo(()=>invitationAcceptAction(account?.id??'',token??''),[account?.id,token]);
 if(token)return <AcceptTeamInvitation key={token} account={account} action={action}/>;
 return <AuthShell screen="accept-invitation"><AuthHeading title="Open your team invitation">Paste the invitation code from the email sent by your workspace manager.</AuthHeading><form className="rr-auth__form" noValidate onSubmit={e=>{e.preventDefault();const parsed=acceptInvitation.safeParse({token:input.trim()});if(!parsed.success){setError('Enter the complete invitation code from your email.');return;}setToken(parsed.data.token);setInput('');setError('');}}><AuthField id="invitation-code" label="Invitation code" value={input} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={43} error={error} onChange={e=>setInput(e.target.value)}/><button type="submit" className="rr-auth__submit">Review invitation</button></form></AuthShell>;
}
