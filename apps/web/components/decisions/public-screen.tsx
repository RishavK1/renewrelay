"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {ClientDecision} from "../../../../packages/ui/decisions/client-decision";
import {AuthNotice} from "../../../../packages/ui/auth/auth-fields";
import type {DecisionFailure,DecisionTerms,PublicDecisionAction} from "../../../../packages/ui/decisions/contracts";
import {publicDecisionSession} from "./public-action";
export function PublicDecisionScreen(){
 const [csrf,setCsrf]=useState<string|null>(null);
 useEffect(()=>{const capture=()=>{const value=location.hash.slice(1);if(/^[\w-]{43}$/.test(value)){history.replaceState(null,"",location.pathname);setCsrf(value);}else setCsrf(old=>old??"");};capture();window.addEventListener("hashchange",capture);return()=>window.removeEventListener("hashchange",capture);},[]);
 return csrf===null?<main id="main-content" className="rr-client-decision__main"><p role="status">Opening secure request…</p></main>:<DecisionSession key={csrf} csrf={csrf}/>;
}
function DecisionSession({csrf}:{csrf:string}){
 const session=useMemo(()=>publicDecisionSession(csrf),[csrf]);const [terms,setTerms]=useState<DecisionTerms|null>(null),[visible,setVisible]=useState(false),[failure,setFailure]=useState<DecisionFailure|null>(null),[busy,setBusy]=useState(false),[remaining,setRemaining]=useState(0);
 const request=useRef<AbortController|null>(null),revision=useRef(0),retryAt=useRef(0),snapshot=useRef<DecisionTerms|null>(null),uncertain=useRef(false),confirmed=useRef(false),loadRef=useRef<()=>Promise<void>>(async()=>{});
 async function load(){request.current?.abort();const abort=new AbortController();request.current=abort;const version=++revision.current;setVisible(false);setBusy(true);setFailure(null);const result=await session.read(abort.signal);if(abort.signal.aborted||version!==revision.current)return;
  if(result.status==="error"){setFailure(result);setBusy(false);if(result.retryAfterSeconds){retryAt.current=Date.now()+result.retryAfterSeconds*1000;setRemaining(result.retryAfterSeconds);}return;}
  if(snapshot.current&&snapshot.current.version!==result.terms.version&&!uncertain.current&&!confirmed.current){setFailure({status:"error",code:"stale_version",message:"The renewal changed while this tab was open. Open the latest email request before responding."});setBusy(false);return;}
  snapshot.current??=result.terms;setTerms(snapshot.current);setVisible(true);setBusy(false);
 }
 loadRef.current=load;
 useEffect(()=>{void loadRef.current();const hide=()=>{request.current?.abort();++revision.current;setVisible(false);};const resume=()=>{hide();if(document.visibilityState==="visible")void loadRef.current();};const restore=(event:PageTransitionEvent)=>{if(event.persisted)void loadRef.current();};document.addEventListener("visibilitychange",resume);window.addEventListener("pagehide",hide);window.addEventListener("pageshow",restore);return()=>{hide();document.removeEventListener("visibilitychange",resume);window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",restore);};},[session]);
 useEffect(()=>{if(!remaining)return;const timer=window.setInterval(()=>setRemaining(Math.max(0,Math.ceil((retryAt.current-Date.now())/1000))),1000);return()=>window.clearInterval(timer);},[remaining]);
 useEffect(()=>{if(failure)document.querySelector<HTMLElement>(".rr-client-decision h1")?.focus();},[failure]);
 const action:PublicDecisionAction=async(command,signal)=>{const result=await session.action(command,signal);if(command.operation==="respond"){uncertain.current=result.status==="error"&&result.code==="connection_error";if(result.status==="success")confirmed.current=true;}return result;};
 const reopen=failure&&["decision_session_required","decision_session_expired","invalid_csrf","decision_unavailable","stale_version"].includes(failure.code);
 return <>{busy&&<main id="main-content" className="rr-client-decision__main"><p role="status">Checking secure request…</p></main>}{failure&&<div className="rr-client-decision"><header className="rr-client-decision__header"><span className="rr-client-decision__brand">RenewRelay</span></header><main id="main-content" className="rr-client-decision__main"><h1 tabIndex={-1}>This request needs attention</h1><section className="rr-client-decision__action"><AuthNotice error>{failure.message}</AuthNotice>{uncertain.current&&<p>A response may already be recorded. Ask the team to confirm it before submitting another.</p>}{reopen?<p>Open the latest decision link from your email. If it is still unavailable, contact the team that sent it.</p>:<button className="rr-decision__primary" type="button" disabled={busy||remaining>0} onClick={()=>void load()}>{remaining?`Try again in ${remaining}s`:"Retry loading"}</button>}</section></main></div>}<div hidden={!visible}>{terms&&<ClientDecision terms={terms} action={action} mainId={visible?"main-content":"decision-hidden"}/>}</div></>;
}
