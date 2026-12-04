// Run against the local hosted app with Google enabled. No identity is created.
import test from 'node:test';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:3000';
const cookie='sb-smjcxekrqqxfebhyypui-auth-token';
for(const [name,path,headers] of [
  ['missing code','/auth/callback',{}],
  ['duplicate code','/auth/callback?code=aaaaaaaaaaaaaaaa&code=bbbbbbbbbbbbbbbb',{}],
  ['cancelled consent','/auth/callback?error=access_denied',{}],
  ['foreign destination','/auth/callback?error=access_denied&next=https://untrusted.invalid',{}],
  ['duplicate session cookie','/auth/callback',{cookie:`${cookie}=first; ${cookie}=second`}],
  ['duplicate verifier cookie','/auth/callback',{cookie:`${cookie}-code-verifier=first; ${cookie}-code-verifier=second`}],
  ['code without verifier','/auth/callback?code=aaaaaaaaaaaaaaaa',{}],
]){
  test(`Google callback safely rejects ${name}`,async()=>{
    const response=await fetch(origin+path,{headers,redirect:'manual'});
    assert.equal(response.status,303);
    assert.equal(response.headers.get('location'),origin+'/login?oauth=failed');
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.ok(response.headers.getSetCookie().every(value=>/Max-Age=0/i.test(value)), 'Failure must not establish a session');
  });
}

test('Google initiation rejects a foreign origin before issuing a verifier',async()=>{
  const response=await fetch(origin+'/api/auth/sign-in/google',{method:'POST',headers:{Origin:'https://untrusted.invalid','Content-Type':'application/json'},body:'{}'});
  assert.equal(response.status,403);
  assert.equal(response.headers.getSetCookie().length,0);
});

test('Google initiation rejects redirect overposting',async()=>{
  const response=await fetch(origin+'/api/auth/sign-in/google',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({redirectTo:'https://untrusted.invalid'})});
  assert.equal(response.status,400);
  assert.equal(response.headers.getSetCookie().length,0);
});

for(const path of ['/api/v1/account/context','/api/v1/workspaces','/account','/workspaces']){
  test(`Malformed hosted cookies recover safely on ${path}`,async()=>{
    const response=await fetch(origin+path,{redirect:'manual',headers:{Cookie:`${cookie}=first; ${cookie}=second; ${cookie}.0=synthetic; ${cookie}-flow-abcdefgh-code-verifier=synthetic`}});
    assert.equal(response.status,path.startsWith('/api/')?400:307);
    if(!path.startsWith('/api/'))assert.equal(new URL(response.headers.get('location'),origin).href,origin+'/login');
    const cleared=response.headers.getSetCookie();
    assert.ok(cleared.some(value=>value.startsWith(cookie+'.0=')));
    assert.ok(cleared.some(value=>value.startsWith(cookie+'-flow-abcdefgh-code-verifier=')));
    assert.ok(cleared.every(value=>/Max-Age=0/i.test(value)&&/HttpOnly/i.test(value)));
    assert.match(response.headers.get('cache-control'),/no-store/);
  });
}


test('Google initiation on the canonical origin issues only a scoped provider URL and PKCE verifier', async()=>{
 const response=await fetch(origin+'/api/auth/sign-in/google',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'});
 assert.equal(response.status,200);
 const body=await response.json(),url=new URL(body.url);
 assert.equal(url.origin,'https://smjcxekrqqxfebhyypui.supabase.co');
 assert.equal(url.pathname,'/auth/v1/authorize');
 assert.equal(url.searchParams.get('redirect_to'),origin+'/auth/callback');
 assert.equal(url.searchParams.get('code_challenge_method'),'s256');
 assert.ok(response.headers.getSetCookie().some(value=>value.startsWith(cookie+'-code-verifier=')));
});
