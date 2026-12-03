"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {AuthNotice} from "../../../../packages/ui/auth/auth-fields";
import {TrackingScreen} from "../../../../packages/ui/tracking/tracking-screen";
import type {TrackingData,TrackingRead,TrackingRelated,TrackingMode} from "../../../../packages/ui/tracking/contracts";
import type {DecisionFailure} from "../../../../packages/ui/decisions/contracts";
import {workspaceAction} from "../workspace/workspace-action";
import {trackingActions} from "./tracking-action";
export function TrackingApp({identity,workspaceId,mode}:{identity:{id:string;mfaEnabled:boolean};workspaceId:string;mode:TrackingMode}){
 const base=`/workspaces/${workspaceId}`,list=`${base}/renewals`;
 const actions=useMemo(()=>({access:workspaceAction(identity.id),reads:trackingActions(identity.id,workspaceId)}),[identity.id,workspaceId]);
 const [workspace,setWorkspace]=useState<{name:string;role:string}|null>(null),[initial,setInitial]=useState<TrackingData|null>(null),[related,setRelated]=useState<TrackingRelated>({cycles:{},requests:{}}),[visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState<DecisionFailure|null>(null),[remaining,setRemaining]=useState(0),[generation,setGeneration]=useState(0);
 const request=useRef<AbortController|null>(null),revision=useRef(0),retryAt=useRef(0),loadRef=useRef<()=>Promise<void>>(async()=>{}),status=useRef<HTMLHeadingElement>(null);
 const read:TrackingRead=async(query,abort)=>{
  request.current?.abort();const controller=new AbortController();request.current=controller;const signal=AbortSignal.any([abort,controller.signal]),current=++revision.current;setVisible(false);setBusy(true);setFailure(null);
  const access=await actions.access({operation:"open",workspaceId},signal);
  const result=access.status==="error"?access:mode==="alerts"?await actions.reads.alerts(query.after,signal):await actions.reads.deliveries(query.after,signal);
  if(signal.aborted||current!==revision.current)return {status:"error",code:"session_unconfirmed",message:"Request was interrupted. Refresh the records."};
  if(result.status==="error"){setFailure(result);setBusy(false);if(result.retryAfterSeconds){retryAt.current=Date.now()+result.retryAfterSeconds*1000;setRemaining(result.retryAfterSeconds);}return result;}
  if(access.status==="success"&&access.operation==="open")setWorkspace(access.workspace);
  const links:TrackingRelated={cycles:{},requests:{}};
  if(mode==="alerts"){for(const row of result.data.items)if("renewal" in row&&row.renewal)links.cycles[row.entityId]=row.renewal;}
  if(mode==="deliveries")for(const row of result.data.items)if("cycleId" in row)links.requests[row.requestId]={cycleId:row.cycleId,service:row.service,clientName:row.clientName};
  setRelated(links);setBusy(false);setVisible(true);return mode==="alerts"?{status:"success",mode:"alerts",page:result.data as Extract<TrackingData,{mode:"alerts"}>["page"]}:{status:"success",mode:"deliveries",page:result.data as Extract<TrackingData,{mode:"deliveries"}>["page"]};
 };
 async function load(){const result=await read({limit:25},new AbortController().signal);if(result.status==="success"){setInitial(result);setGeneration(n=>n+1);}}
 loadRef.current=load;
 useEffect(()=>{void loadRef.current();const hide=()=>{request.current?.abort();++revision.current;setVisible(false);};const resume=()=>{hide();if(document.visibilityState==="visible")void loadRef.current();};const restore=(e:PageTransitionEvent)=>{if(e.persisted)void loadRef.current();};document.addEventListener("visibilitychange",resume);window.addEventListener("pagehide",hide);window.addEventListener("pageshow",restore);return()=>{hide();document.removeEventListener("visibilitychange",resume);window.removeEventListener("pagehide",hide);window.removeEventListener("pageshow",restore);};},[actions,mode]);
 useEffect(()=>{if(failure)status.current?.focus();},[failure]);useEffect(()=>{if(!remaining)return;const timer=window.setInterval(()=>setRemaining(Math.max(0,Math.ceil((retryAt.current-Date.now())/1000))),1000);return()=>window.clearInterval(timer);},[remaining]);
 const recovery=failure?.code==="unauthenticated"?"/login":failure?.code==="email_unverified"?"/check-email":failure?.code==="mfa_required"?identity.mfaEnabled?"/two-factor":"/setup-authenticator":null;
 const work=<section className="rr-tracking__work"><h2>Current renewal work</h2><p>These queues use current renewal filters. Delivery failures include recorded problems on an active request; a later send may have succeeded. Recorded alert events may already be resolved.</p><nav aria-label="Current work queues">{([["due_soon","Upcoming deadlines"],["overdue","Overdue renewals"],["blocked","Provider blockers"],["delivery_failed","Delivery failures"]] as const).map(([bucket,label])=><a key={bucket} className="rr-clients__outline-action" href={`${list}?bucket=${bucket}`}>{label}</a>)}</nav></section>;
 return <div className="rr-workspace-app"><header className="rr-workspace-app__header"><a className="rr-dashboard__brand" href="/workspaces">RenewRelay</a><a className="rr-clients__outline-action" href="/account">Your account</a></header><main id="main-content" className="rr-workspace-app__main"><nav className="rr-workspace-app__actions rr-client-app__nav" aria-label="Workspace navigation"><a className="rr-clients__outline-action" href={list}>Renewals</a><a className="rr-clients__outline-action" href={`${base}/deliveries`}>Deliveries</a>{workspace?.role==="owner"&&<a className="rr-clients__outline-action" href={`${base}/alerts`}>Alerts</a>}<a className="rr-clients__outline-action" href={base}>Workspace overview</a></nav>
 {busy&&<p role="status">Checking access and loading activity…</p>}{failure&&<section className="rr-workspace-app__status"><h1 ref={status} tabIndex={-1}>{mode==="alerts"&&failure.code==="forbidden"?"Recorded alerts are owner-only":"Activity couldn’t be loaded"}</h1><AuthNotice error>{mode==="alerts"&&failure.code==="forbidden"?"The workspace owner can review recorded alert events. Current renewal work and delivery tracking use their own access rules.":failure.message}</AuthNotice><div className="rr-workspace-app__actions"><button type="button" className="rr-dashboard__primary" disabled={busy||remaining>0} onClick={()=>void load()}>{remaining?`Try again in ${remaining}s`:"Retry loading"}</button><a className="rr-clients__outline-action" href={list}>Current renewal work</a>{recovery&&<a className="rr-clients__outline-action" href={recovery}>Restore account access</a>}</div></section>}
 <div hidden={!visible}>{workspace&&<p className="rr-client-app__context">{workspace.name}</p>}{initial&&<TrackingScreen key={generation} initial={initial} related={related} read={read} renewalsHref={list} deliveriesHref={`${base}/deliveries`} detailHref={id=>`${list}/${id}`} requestHref={(id,requestId)=>`${list}/${id}/requests/${requestId}/resend`} currentWork={work}/>}</div></main></div>;
}
