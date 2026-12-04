import { webConfig } from "../../../packages/contracts/environment";
import { openDatabase } from "../../../packages/db/database";
import { InviteCredentials } from "../../../packages/domain/invite-credentials";
import { createMailer } from "../../../packages/integrations/smtp";
import { hostedAuthRequest, hostedAuthSettings, hostedSession } from "../../../packages/integrations/supabase-session";
import { createLegacyFixtureAuth } from "./legacy-auth-fixture";

function createRuntime() {
  const config=webConfig();
  const url=new URL(config.BETTER_AUTH_URL);
  const localHttp=url.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(url.hostname);
  const db=openDatabase(config.DATABASE_URL),authDb=openDatabase(config.AUTH_DATABASE_URL,4);
  const sendMail=createMailer({smtpUrl:config.SMTP_URL,from:config.MAIL_FROM});
  const legacyAuth=process.env.RR_TEST_LEGACY_AUTH==="true"?createLegacyFixtureAuth(config,authDb,sendMail,url,localHttp):null;
  const hosted=legacyAuth?null:hostedAuthSettings(config);
  const auth=legacyAuth??{api:{getSession:async({headers}:{headers:Headers;query?:{disableCookieCache?:boolean}})=>{
    if(!hosted)throw new Error("Hosted identity is not configured.");
    return hostedSession(hostedAuthRequest(hosted,headers),hosted,authDb);
  }}};
  return {db,authDb,auth,legacyAuth,hosted,sendMail,trustedIpHeader:config.TRUSTED_CLIENT_IP_HEADER,
    decisionSecret:config.BETTER_AUTH_SECRET,origin:url.origin,
    credentials:new InviteCredentials(Buffer.from(config.INVITE_ENCRYPTION_KEY,"base64url"))};
}
const cache=globalThis as typeof globalThis & {renewRelayRuntime?:ReturnType<typeof createRuntime>};
export function runtime(){return cache.renewRelayRuntime??=createRuntime();}
