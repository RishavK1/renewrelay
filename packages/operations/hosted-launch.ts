import { devNull } from "node:os";
import { webConfig, workerConfig } from "../contracts/environment";
import { hostedAuthSettings } from "../integrations/supabase-session";

/** Local hosted-service entry points never pass management/migration credentials
 * to the web or worker process and never merge the old loopback .env file. */
export function hostedLaunch(mode: string, input: Record<string,string|undefined>, inherited: Record<string,string|undefined>) {
  if(!["dev","start","worker"].includes(mode))throw new Error("Choose dev, start or worker.");
  if(input.RR_TEST_LEGACY_AUTH==="true")throw new Error("Hosted launch cannot use legacy fixtures.");
  const config=mode==="worker"?workerConfig(input):webConfig(input);
  if(!config.SUPABASE_PROJECT_REF)throw new Error("Hosted launch requires a pinned Supabase project.");
  if(mode!=="worker")hostedAuthSettings(config);
  if(config.RENEWRELAY_ENV!=="local")throw new Error("Use deployment-managed settings for staging and production.");
  const app=new URL(config.BETTER_AUTH_URL);
  if(!["127.0.0.1","localhost","[::1]"].includes(app.hostname))throw new Error("This entry point is for local hosted-service verification.");
  const env:Record<string,string>={DOTENV_CONFIG_PATH:devNull,NODE_ENV:mode==="dev"?"development":"production"};
  for(const key of ["PATH","HOME","TMPDIR","TEMP","TMP","LANG","LC_ALL","TZ","SYSTEMROOT","WINDIR"]){
    if(inherited[key])env[key]=inherited[key]!;
  }
  for(const [key,value] of Object.entries(config))if(value!==undefined)env[key]=String(value);
  const args=mode==="worker"?["--import","tsx","apps/worker/main.ts"]:["node_modules/next/dist/bin/next",mode,"apps/web","--hostname",app.hostname==="localhost"?"127.0.0.1":app.hostname,"--port",app.port||"3000"];
  return {args,env};
}
