import test from "node:test";
import assert from "node:assert/strict";
import { hostedAuthRequest, hostedAuthSettings, clearHostedAuthCookies } from "../packages/integrations/supabase-session";

const project="abcdefghijklmnopqrst";
const settings={project,url:`https://${project}.supabase.co`,key:"sb_publishable_synthetic",origin:"https://app.example.test",google:false};
const cookie=`sb-${project}-auth-token`;

test("hosted cookie parsing rejects duplicate names before parser normalization",()=>{
  for(const name of [cookie,`${cookie}.0`,`${cookie}-code-verifier`]){
    assert.throws(()=>hostedAuthRequest(settings,new Headers({cookie:`${name}=first; ${name}=second`})),/could not be read/);
  }
  assert.throws(()=>hostedAuthRequest(settings,new Headers({cookie:"x".repeat(32769)})),/could not be read/);
});

test("hosted cookie clearing is host-only, HttpOnly, secure and never cacheable",()=>{
  const context=hostedAuthRequest(settings,new Headers({cookie:`unrelated=keep; ${cookie}.0=synthetic; ${cookie}.1=other`}));
  context.clear();
  assert.equal(context.cookieHeader(),"unrelated=keep");
  const response=context.apply(new Response());
  const cleared=response.headers.getSetCookie();
  assert.equal(cleared.length,2);
  for(const header of cleared){
    assert.match(header,/Max-Age=0/i);assert.match(header,/HttpOnly/i);assert.match(header,/Secure/i);assert.match(header,/SameSite=Lax/i);assert.doesNotMatch(header,/Domain=/i);
  }
  assert.match(response.headers.get("cache-control")!,/private, no-store/);
  assert.equal(response.headers.get("pragma"),"no-cache");
});

test("hosted settings pin project URL and require explicit provider enablement",()=>{
  const config={SUPABASE_PROJECT_REF:project,SUPABASE_URL:settings.url,SUPABASE_PUBLISHABLE_KEY:settings.key,BETTER_AUTH_URL:settings.origin};
  assert.equal(hostedAuthSettings(config).google,false);
  assert.equal(hostedAuthSettings({...config,SUPABASE_GOOGLE_ENABLED:"true"}).google,true);
  assert.throws(()=>hostedAuthSettings({...config,SUPABASE_URL:"https://foreign.supabase.co"}),/pinned/);
});

test("malformed hosted cookie recovery is bounded and never clears other applications",()=>{
  const raw=`unrelated=keep; ${cookie}=first; ${cookie}=second; ${cookie}.0=chunk; ${cookie}-code-verifier=verifier; ${cookie}-foreign=keep; ${cookie}-flow-abcdefgh-code-verifier=verifier; ${cookie}-flows-code-verifier=index`;
  const response=clearHostedAuthCookies(settings,new Headers({cookie:raw}),new Response());
  const cleared=response.headers.getSetCookie();
  assert.equal(cleared.length,5);
  for(const value of cleared){assert.match(value,/Max-Age=0/);assert.match(value,/HttpOnly/);assert.match(value,/Secure/);assert.doesNotMatch(value,/unrelated|foreign|first|second|chunk|Domain=/);}
  const many=Array.from({length:100},(_,i)=>`${cookie}.${i}=synthetic`).join('; ');
  assert.ok(clearHostedAuthCookies(settings,new Headers({cookie:many}),new Response()).headers.getSetCookie().length<=32);
});
