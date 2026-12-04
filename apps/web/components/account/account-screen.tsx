"use client";
import { DashboardLoading } from "../../../../packages/ui/dashboard/dashboard-loading";
import {useEffect,useMemo,useRef,useState} from "react";
import {AccountOverview} from "../../../../packages/ui/account/account-overview";
import {AccountSessions} from "../../../../packages/ui/account/account-sessions";
import {AccountSecurity,PersonalExport} from "../../../../packages/ui/account/account-data";
import {AccountDeletion} from "../../../../packages/ui/account/account-delete";
import {SignoutScreen} from "../../../../packages/ui/account/signout-screen";
import {AuthNotice} from "../../../../packages/ui/auth/auth-fields";
import type {AccountReadAction,AccountSession,AccountExport,SecurityEvent,Page,DeletionEligibility} from "../../../../packages/ui/account/contracts";
import type {DecisionFailure} from "../../../../packages/ui/decisions/contracts";
import {accountActions,accountReads,type AccountContext} from "./account-action";
export type AccountMode='overview'|'sessions'|'security'|'export'|'delete'|'sign-out';
export function AccountScreen({identity,mode}:{identity:string;mode:AccountMode}){
 const reads=useMemo(()=>accountReads(identity),[identity]);const [context,setContext]=useState<AccountContext|null>(null),[sessionId,setSessionId]=useState<string|null>(null),[sessions,setSessions]=useState<Page<AccountSession>|null>(null),[events,setEvents]=useState<Page<SecurityEvent>|null>(null),[data,setData]=useState<AccountExport|null>(null),[eligibility,setEligibility]=useState<DeletionEligibility|null>(null);
 const [visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState<DecisionFailure|null>(null),[ended,setEnded]=useState(false),[wait,setWait]=useState(0);const request=useRef<AbortController|null>(null),revision=useRef(0),until=useRef(0),loadRef=useRef<()=>Promise<void>>(async()=>{}),heading=useRef<HTMLHeadingElement>(null),endedRef=useRef(false);
 const actions=useMemo(()=>accountActions(identity,sessionId??''),[identity,sessionId]);
 function failed(error:DecisionFailure){setFailure(error);setVisible(false);setBusy(false);if(error.retryAfterSeconds){until.current=Date.now()+error.retryAfterSeconds*1000;setWait(error.retryAfterSeconds);}}
 const read:AccountReadAction=async(command,signal)=>{const result=await reads.read(command,signal);if(result.status==='error')failed(result);return result;};
 async function load(){if(endedRef.current)return;request.current?.abort();const controller=new AbortController();request.current=controller;const current=++revision.current;setBusy(true);setFailure(null);const result=await reads.context(controller.signal);if(controller.signal.aborted||current!==revision.current)return;if(result.status==='error'){failed(result);return;}
 if(sessionId&&result.data.currentSessionId!==sessionId){failed({status:'error',code:'reauthentication_required',message:'Your sign-in changed. Reopen account settings before continuing.'});return;}
 const operation=mode==='sessions'?'sessions':mode==='security'?'events':mode==='export'?'export':mode==='delete'?'eligibility':null;
 if(operation){const page=await reads.read(operation==='eligibility'?{operation}:{operation,query:{limit:25}},controller.signal);if(controller.signal.aborted||current!==revision.current)return;if(page.status==='error'){failed(page);return;}if(page.operation==='sessions')setSessions(old=>old??page.page);if(page.operation==='events')setEvents(old=>old??page.page);if(page.operation==='export')setData(old=>old??page.data);if(page.operation==='eligibility')setEligibility(page.data);}
 setContext(result.data);setSessionId(old=>old??result.data.currentSessionId);setVisible(true);setBusy(false);}
 loadRef.current=load;
 useEffect(()=>{void loadRef.current();const hide=()=>{request.current?.abort();++revision.current;setVisible(false);};const resume=()=>{if(endedRef.current)return;hide();if(document.visibilityState==='visible')void loadRef.current();};const restore=(e:PageTransitionEvent)=>{if(e.persisted&&!endedRef.current)void loadRef.current();};document.addEventListener('visibilitychange',resume);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',restore);return()=>{hide();document.removeEventListener('visibilitychange',resume);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',restore);};},[reads,mode]);
 useEffect(()=>{if(failure)heading.current?.focus();},[failure]);useEffect(()=>{if(!wait)return;const timer=setInterval(()=>setWait(Math.max(0,Math.ceil((until.current-Date.now())/1000))),1000);return()=>clearInterval(timer);},[wait]);
 function end(){endedRef.current=true;setEnded(true);request.current?.abort();++revision.current;}
 const profile=context?.profile,access=context?.access;
 return <div className="rr-workspace-app"><section className="rr-workspace-app__main">{busy && <DashboardLoading label="Loading account" initial={!visible} />}{failure&&<section className="rr-workspace-app__status"><h1 ref={heading} tabIndex={-1}>Account information couldn’t be loaded</h1><AuthNotice error>{failure.message}</AuthNotice><div className="rr-follow__actions"><button className="rr-dashboard__primary" disabled={busy||wait>0} onClick={()=>void load()}>{wait?`Try again in ${wait}s`:'Retry loading'}</button><a className="rr-clients__outline-action" href="/login?reauth=1">Check sign-in</a></div></section>}
 <div inert={busy} hidden={!visible}>{context&&profile&&access&&<>{mode==='overview'&&<AccountOverview profile={profile}/>} {mode==='sessions'&&sessions&&<AccountSessions profile={profile} access={access} initialPage={sessions} currentSessionId={sessionId} read={read} revoke={actions.revoke} onIdentityEnded={end} onUnconfirmedEnd={end}/>} {mode==='security'&&events&&<AccountSecurity profile={profile} initialPage={events} read={read}/>} {mode==='export'&&data&&<PersonalExport profile={profile} initialData={data} read={read}/>} {mode==='delete'&&<AccountDeletion profile={profile} access={access} initialEligibility={eligibility} read={read} action={actions.remove} onDeleted={end} onUnconfirmed={end}/>} {mode==='sign-out'&&<SignoutScreen action={actions.logout} onEnded={end} onUnconfirmed={end}/>}</>}</div>{ended&&<p className="rr-auth__hint" role="status">This screen will not load further account data. Sign in again before continuing.</p>}</section></div>;
}
