import {readFile,stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import dotenv from 'dotenv';
import {hostedLaunch} from '../packages/operations/hosted-launch.ts';

const path='.env.supabase.local';
try{
  const info=await stat(path);
  if(process.platform!=='win32'&&(info.mode&0o077)!==0)throw new Error('Restrict the private hosted configuration to owner access.');
  const {args,env}=hostedLaunch(process.argv[2],dotenv.parse(await readFile(path)),process.env);
  const child=spawn(process.execPath,args,{env,stdio:'inherit'});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>child.kill(signal));
  child.once('error',()=>{console.error('Hosted service could not start.');process.exitCode=1;});
  child.once('exit',code=>{process.exitCode=code??1;});
}catch(error){
  // Configuration validators only disclose field names; never print file contents.
  console.error(error instanceof Error&&error.message.startsWith('Invalid server configuration:')?error.message:'Hosted launch failed. Check the private configuration, project pin and file permissions.');
  process.exitCode=1;
}
