import {randomBytes} from 'node:crypto';
import {mkdir,readFile,rename,rmdir,stat,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const DEFAULT_RETRY = 3600;
const rateLimit = seconds => Object.assign(Error('Provider requests are paused'),{status:429,retryAfter:seconds});
export function retryAfterSeconds(header,now=Date.now()){
  const value=String(header??'').trim();
  if(/^\d+$/.test(value))return Math.min(Number.MAX_SAFE_INTEGER,Math.max(1,Number(value)));
  const date=/GMT$/i.test(value)?Date.parse(value):NaN;
  return Number.isFinite(date)?Math.max(1,Math.ceil((date-now)/1000)):DEFAULT_RETRY;
}

export function createProviderCooldown(dir,{now=Date.now}={}){
  const path=join(dir,'cooldown.json'), browserPath=join(dir,'media-failure.json');
  const lock=join(dir,'.provider-request-lock'), browserLock=join(dir,'.media-failure-lock');
  async function readState(file){
    try{
      const data=JSON.parse(await readFile(file,'utf8'));
      if(!Number.isSafeInteger(data.blockedUntil)||data.blockedUntil<0)throw Error('Invalid cooldown file');
      if(data.pending!==undefined&&typeof data.pending!=='boolean')throw Error('Invalid cooldown file');
      return data;
    }catch(error){if(error.code==='ENOENT')return {blockedUntil:0};throw error;}
  }
  async function writeState(file,state){
    const tmp=join(dir,'.cooldown-'+randomBytes(12).toString('hex'));
    try{
      await writeFile(tmp,JSON.stringify(state),{mode:0o600,flag:'wx'});
      await rename(tmp,file);
    }finally{await unlink(tmp).catch(()=>{});}
  }
  async function writeDeadline(file,seconds){
    const duration=Number.isFinite(seconds)&&seconds>0?Math.ceil(seconds):DEFAULT_RETRY;
    const blockedUntil=Math.min(Number.MAX_SAFE_INTEGER,Math.max((await readState(file)).blockedUntil,now()+duration*1000));
    await writeState(file,{blockedUntil});
  }
  async function acquire(path){
    try{await mkdir(path,{mode:0o700});}
    catch(error){if(error.code==='EEXIST')throw Object.assign(Error('Provider request already running or stopped for safety'),{status:409});throw error;}
  }
  async function assertReady(){
    const updating=await stat(browserLock).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
    if(updating)throw Object.assign(Error('Browser safety pause is being recorded'),{status:409});
    const providerRemaining=Math.ceil(((await readState(path)).blockedUntil-now())/1000);
    if(providerRemaining>0)throw rateLimit(providerRemaining);
    const mediaState=await readState(browserPath);
    if(mediaState.pending)throw Object.assign(Error('Native media response needs review'),{status:503,reviewRequired:true});
    const localRemaining=Math.ceil((mediaState.blockedUntil-now())/1000);
    if(localRemaining>0){
      if(mediaState.pending===false)throw rateLimit(localRemaining);
      // Older versions persisted a short local throttle using only blockedUntil.
      throw Object.assign(Error('Legacy local media safety pause'),{status:503,retryAfter:localRemaining});
    }
  }
  async function run(fn){
    await acquire(lock);
    let release=true;
    try{
      await assertReady();
      try{return await fn();}
      catch(error){
        if(error.status===429){
          // Keep the lock if the cooldown cannot be saved. Do not silently resume traffic.
          release=false;
          await writeDeadline(path,Number(error.retryAfter));
          release=true;
        }
        throw error;
      }
    }finally{if(release)await rmdir(lock);}
  }
  async function updateMediaState(change){
    // Separate from the request lock so an arriving browser report is not lost during a portal operation.
    await acquire(browserLock);
    let release=false;
    try{
      const current=await readState(browserPath);
      await writeState(browserPath,change(current));
      release=true;
    }finally{if(release)await rmdir(browserLock);}
  }
  async function recordMediaFailure(){
    await updateMediaState(current=>({...current,pending:true}));
    return {reviewRequired:true};
  }
  async function resolveMediaFailure({blockedUntil,confirmedNonLimit}={}){
    const hasDeadline=Number.isSafeInteger(blockedUntil)&&blockedUntil>0;
    if(hasDeadline===(confirmedNonLimit===true)||(!hasDeadline&&blockedUntil!==undefined))throw Error('Specify exactly one verified outcome');
    // Keep every already recorded deadline, even when classifying this report as non-429.
    await updateMediaState(current=>({blockedUntil:Math.max(current.blockedUntil,blockedUntil??0),pending:false}));
  }
  return {run,assertReady,recordMediaFailure,resolveMediaFailure};
}
