import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {marketingAppHref} from '../apps/marketing/lib/app-links';
import {PreviewAction} from '../apps/marketing/components/ui/preview-action';
test('built marketing actions are usable links to the configured canonical app origin',()=>{
 const before=process.env.NEXT_PUBLIC_APP_ORIGIN;process.env.NEXT_PUBLIC_APP_ORIGIN='http://127.0.0.1:3000';
 try{for(const [href,label] of [['/login','Log in'],['/signup','Start free trial']] as const){const html=renderToStaticMarkup(createElement(PreviewAction,{href,children:label}));assert.match(html,new RegExp('href="http://127.0.0.1:3000'+href+'"'));assert.doesNotMatch(html,/disabled|Coming soon|Open authentication UI preview/);}}finally{if(before===undefined)delete process.env.NEXT_PUBLIC_APP_ORIGIN;else process.env.NEXT_PUBLIC_APP_ORIGIN=before;}
});
test('marketing app destinations reject non-origin URLs, credentials and unsafe schemes',()=>{
 assert.equal(marketingAppHref('/login'),'https://app.renewrelay.getvout.com/login');
 assert.equal(marketingAppHref('/signup','http://127.0.0.1:3000'),'http://127.0.0.1:3000/signup');
 for(const origin of ['javascript:alert(1)','http://untrusted.example','https://user:password@example.test','https://example.test/path','https://example.test/?token=value','https://example.test/#private'])assert.throws(()=>marketingAppHref('/login',origin));
});
