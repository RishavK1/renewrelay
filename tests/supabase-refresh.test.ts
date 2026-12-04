import test from "node:test";
import assert from "node:assert/strict";
import { hostedAuthRequest } from "../packages/integrations/supabase-session";

const project="abcdefghijklmnopqrst";
const settings={project,url:`https://${project}.supabase.co`,key:"sb_publishable_synthetic",origin:"https://app.example.test",google:true};
const users=["10000000-0000-4000-8000-000000000001","10000000-0000-4000-8000-000000000002"];
const token=(user:string,exp:number)=>[Buffer.from(JSON.stringify({alg:"HS256",typ:"JWT"})).toString('base64url'),Buffer.from(JSON.stringify({sub:user,exp,iat:exp-3600})).toString('base64url'),'synthetic-signature'].join('.');

test("parallel hosted refreshes keep users and rotated cookies request-scoped",async()=>{
  const original=globalThis.fetch;
  const refreshed:string[]=[];
  const now=Math.floor(Date.now()/1000);
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,settings.url);
    assert.equal(url.pathname,'/auth/v1/token');
    const body=JSON.parse(String(init?.body));
    const refresh=url.searchParams.get('grant_type')==='refresh_token';
    const user=refresh?String(body.refresh_token).replace('old-',''):String(body.email).split('@')[0];
    assert.ok(user);
    assert.ok(users.includes(user));
    if(refresh)refreshed.push(user);
    const exp=refresh?now+3600:now-120;
    return Response.json({access_token:token(user,exp),token_type:'bearer',refresh_token:(refresh?'new-':'old-')+user,expires_at:exp,expires_in:refresh?3600:-120,user:{id:user,aud:'authenticated',email:user+'@example.test'}});
  };
  try{
    const contexts=await Promise.all(users.map(async user=>{
      const login=hostedAuthRequest(settings,new Headers());
      const signed=await login.client.auth.signInWithPassword({email:user+'@example.test',password:'synthetic-only'});
      assert.equal(signed.error,null);
      return hostedAuthRequest(settings,new Headers({cookie:login.cookieHeader()}));
    }));
    const sessions=await Promise.all(contexts.map(context=>context.client.auth.getSession()));
    for(let i=0;i<users.length;i++){
      assert.equal(sessions[i]!.error,null);
      assert.equal(sessions[i]!.data.session?.user.id,users[i]);
      assert.equal(sessions[i]!.data.session?.refresh_token,'new-'+users[i]);
      const headers=contexts[i]!.apply(new Response()).headers.getSetCookie();
      assert.ok(headers.length>0);
      for(const header of headers){assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Lax/);}
    }
    assert.deepEqual(refreshed.sort(),[...users].sort());
    assert.notEqual(contexts[0]!.cookieHeader(),contexts[1]!.cookieHeader());
  }finally{globalThis.fetch=original;}
});

test("parallel Google starts issue distinct short-lived PKCE verifiers",async()=>{
  const contexts=users.map(()=>hostedAuthRequest(settings,new Headers()));
  const starts=await Promise.all(contexts.map(context=>context.client.auth.signInWithOAuth({provider:'google',options:{redirectTo:settings.origin+'/auth/callback',skipBrowserRedirect:true,scopes:'openid email profile'}})));
  const urls=starts.map(result=>new URL(result.data.url!));
  assert.notEqual(urls[0]!.searchParams.get('code_challenge'),urls[1]!.searchParams.get('code_challenge'));
  for(let i=0;i<contexts.length;i++){
    assert.equal(urls[i]!.origin,settings.url);
    assert.equal(urls[i]!.searchParams.get('code_challenge_method'),'s256');
    assert.equal(urls[i]!.searchParams.get('redirect_to'),settings.origin+'/auth/callback');
    const cookies=contexts[i]!.apply(new Response()).headers.getSetCookie();
    assert.ok(cookies.length>=1);
    for(const cookie of cookies){assert.match(cookie,/Max-Age=300/);assert.match(cookie,/HttpOnly/);}
  }
});
