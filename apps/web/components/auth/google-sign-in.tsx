"use client";
import {useEffect,useRef,useState} from "react";
import {AuthNotice} from "../../../../packages/ui/auth/auth-fields";

export function GoogleSignIn({providerOrigin}:{providerOrigin:string}){
 const [pending,setPending]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function start(){
  if(request.current)return;
  const controller=new AbortController();request.current=controller;setPending(true);setError('');
  try{
   const response=await fetch('/api/auth/sign-in/google',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
   const result:unknown=await response.json();
   if(!response.ok||!result||typeof result!=='object'||!('url' in result)||typeof result.url!=='string')throw new Error('Unavailable');
   const url=new URL(result.url);
   if(url.origin!==providerOrigin||url.pathname!=='/auth/v1/authorize'||url.username||url.password||url.hash)throw new Error('Invalid redirect');
   window.location.assign(url.href);
  }catch{if(!controller.signal.aborted){setError('Google sign-in couldn’t be started. Try again or use email and password.');setPending(false);request.current=null;}}
 }
 return <div className="rr-auth__provider" aria-busy={pending}><button className="rr-auth__submit rr-auth__provider-button" type="button" disabled={pending} onClick={()=>void start()}>{pending?'Opening Google…':'Continue with Google'}</button>{error&&<AuthNotice error>{error}</AuthNotice>}<p className="rr-auth__provider-divider">or use your email</p></div>;
}
