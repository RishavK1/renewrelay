import { createServerClient, parseCookieHeader, serializeCookieHeader, type CookieOptions } from "@supabase/ssr";
import { z } from "zod";
import type { PrismaClient } from "../db/generated/client";
import { DomainError } from "../domain/errors";
import { lookupSupabaseIdentity, verifySupabaseIdentity } from "./supabase-identity";

export type HostedAuthSettings = { url: string; key: string; project: string; origin: string; google: boolean };
export function hostedAuthSettings(config: { SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string; SUPABASE_PROJECT_REF?: string; BETTER_AUTH_URL: string; SUPABASE_GOOGLE_ENABLED?: string }): HostedAuthSettings {
  const project=config.SUPABASE_PROJECT_REF,key=config.SUPABASE_PUBLISHABLE_KEY,url=config.SUPABASE_URL;
  if(!project||!/^[a-z]{20}$/.test(project)||!key?.startsWith("sb_publishable_")||url!==`https://${project}.supabase.co`) throw new Error("Configure the pinned Supabase Auth URL and publishable key.");
  return {url,key,project,origin:new URL(config.BETTER_AUTH_URL).origin,google:config.SUPABASE_GOOGLE_ENABLED==="true"};
}

export function hostedAuthRequest(settings: HostedAuthSettings, headers: Headers) {
  const raw=headers.get("cookie")??"";
  if(raw.length>32_768)throw new DomainError(400,"invalid_request","The account cookie could not be read.");
  const prefix=`sb-${settings.project}-auth-token`;
  const incoming=new Map<string,string>();
  // Detect ambiguity before the cookie parser collapses duplicate names.
  const names=new Set<string>();
  for(const part of raw.split(';')){
    const separator=part.indexOf('=');
    if(separator<0)continue;
    const name=part.slice(0,separator).trim();
    if(!name.startsWith(prefix))continue;
    if(names.has(name))throw new DomainError(400,"invalid_request","The account cookie could not be read.");
    names.add(name);
  }
  const parsedCookies=parseCookieHeader(raw);
  for(const cookie of parsedCookies){
    if(!cookie.name.startsWith(prefix))continue;
    if(incoming.has(cookie.name))throw new DomainError(400,"invalid_request","The account cookie could not be read.");
    incoming.set(cookie.name,cookie.value??"");
  }
  const changed=new Map<string,{value:string;options:CookieOptions}>();
  const cacheHeaders=new Headers();
  const secure=settings.origin.startsWith("https:");
  const client=createServerClient(settings.url,settings.key,{
    cookieOptions:{httpOnly:true,secure,sameSite:"lax",path:"/",maxAge:7*86400},
    cookies:{
      getAll:()=>Array.from(incoming,([name,value])=>({name,value})),
      setAll:(cookies,headersToSet)=>{
        for(const {name,value,options} of cookies){
          if(options.maxAge===0)incoming.delete(name);else incoming.set(name,value);
          changed.set(name,{value,options:{...options,httpOnly:true,secure,sameSite:"lax",path:"/",domain:undefined,...(name.endsWith("-code-verifier")&&options.maxAge!==0?{maxAge:300}:{})}});
        }
        for(const [name,value] of Object.entries(headersToSet))cacheHeaders.set(name,value);
      },
    },
  });
  return {client,
    cookieHeader:()=>[...parsedCookies.filter(c=>!c.name.startsWith(prefix)).map(c=>`${c.name}=${encodeURIComponent(c.value??"")}`),...Array.from(incoming,([name,value])=>`${name}=${encodeURIComponent(value)}`)].join("; "),
    apply:(response:Response)=>{
      for(const [name,{value,options}] of changed)response.headers.append("Set-Cookie",serializeCookieHeader(name,value,options));
      cacheHeaders.forEach((value,name)=>response.headers.set(name,value));
      response.headers.set("Cache-Control","private, no-store, max-age=0");
      response.headers.set("Pragma","no-cache");
      return response;
    },
    clear:()=>{for(const name of incoming.keys())changed.set(name,{value:"",options:{httpOnly:true,secure,sameSite:"lax",path:"/",maxAge:0}});incoming.clear();},
  };
}
export type HostedAuthRequest = ReturnType<typeof hostedAuthRequest>;

/** Recover from malformed browser storage without trusting parsed cookie values. */
export function clearHostedAuthCookies(settings: HostedAuthSettings, headers: Headers, response: Response) {
  const prefix=`sb-${settings.project}-auth-token`;
  const names=new Set([prefix,`${prefix}-code-verifier`]);
  for(const part of (headers.get("cookie")??"").slice(0,32_768).split(';')){
    const name=part.slice(0,part.indexOf('=')).trim();
    const suffix=name.slice(prefix.length);
    if(name.startsWith(prefix)&&/^(?:-(?:code-verifier|flows-code-verifier|flow-[A-Za-z0-9_-]{8,64}-code-verifier))?(?:\.\d{1,2})?$/.test(suffix)&&names.size<32)names.add(name);
  }
  for(const name of names)response.headers.append("Set-Cookie",serializeCookieHeader(name,"",{httpOnly:true,secure:settings.origin.startsWith('https:'),sameSite:'lax',path:'/',maxAge:0}));
  response.headers.set("Cache-Control","private, no-store, max-age=0");
  return response;
}

export async function hostedSession(context: HostedAuthRequest, settings: HostedAuthSettings, db: PrismaClient) {
  // Cookie data is token storage only. Never authorize its embedded user object.
  const result=await context.client.auth.getSession();
  if(result.error){
    if([400,401,403].includes(result.error.status??0))return null;
    throw new DomainError(503,"temporarily_unavailable","Sign-in is temporarily unavailable.");
  }
  const token=result.data.session?.access_token;
  if(!token)return null;
  const verified=await verifySupabaseIdentity(context.client.auth,`${settings.url}/auth/v1`,token);
  return verified?lookupSupabaseIdentity(db,verified):null;
}

export const providerTokenHash=z.string().regex(/^[A-Za-z0-9_-]{16,128}$/);
