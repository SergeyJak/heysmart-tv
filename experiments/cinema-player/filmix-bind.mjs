import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {requestPortalXml,portalPageUrl} from './catalog-probe.mjs';
import {readFxmlXml} from './fxml-xml.mjs';

export const ACTIVATION_PAGE='https://filmix.lat/consoles';

export function activatedSession(xml,device){
  const doc=readFxmlXml(xml);
  const c=doc.channels[0];
  if(doc.channels.length!==1||c?.title!=='Каталог'||!c.playlist_url)return false;
  portalPageUrl(c.playlist_url,device);
  return true;
}

export function bindingChallenge(doc,device){
  const c=doc.channels[0];
  if(doc.channels.length!==1||c?.title!=='Добавьте устройство'||!c.playlist_url)throw new Error('Unexpected activation response');
  const refresh=portalPageUrl(c.playlist_url,device);
  if(!/^\/fork\/token-refresh\/[^/]+\/?$/.test(new URL(refresh).pathname))throw new Error('Unexpected activation endpoint');
  const plain=String(c.description||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/gi,' ').replace(/\s+/g,' ');
  const code=/Код устройства:\s*([A-Za-z0-9]{4})(?![A-Za-z0-9])/i.exec(plain)?.[1];
  if(!code)throw new Error('Activation code not found');
  return {code,refresh};
}

export async function bindExistingDevice({device,request=requestPortalXml,confirm,save}){
  // Never create a new device identity, rotate it, or use binding to retry media.
  const initial=await request('/fork/',device);
  if(activatedSession(initial.xml,device)){await save(initial.xml);return 'already-active';}
  const challenge=bindingChallenge(initial.doc,device);
  if(!await confirm(challenge.code))return 'cancelled';
  const refreshed=await request(challenge.refresh,device);
  if(!activatedSession(refreshed.xml,device))throw new Error('Activation not confirmed; previous session retained');
  await save(refreshed.xml);
  return 'activated';
}

export async function saveSession(dir,xml){
  const tmp=join(dir,'.session-'+randomBytes(12).toString('hex'));
  try{
    await writeFile(tmp,xml,{mode:0o600,flag:'wx'});
    await rename(tmp,join(dir,'session.xml'));
  }finally{await unlink(tmp).catch(()=>{});}
}

async function main(){
  const dir=join(homedir(),'.config','heysmart-cinema-lab');
  const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
  if(!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(device))throw new Error('Existing device ID required');
  if(!process.stdin.isTTY)throw new Error('Interactive terminal required');
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try{
    const result=await bindExistingDevice({device,save:xml=>saveSession(dir,xml),confirm:async code=>{
      console.log('\nКод устройства: '+code+'\nОткрой '+ACTIVATION_PAGE+' в своём аккаунте Filmix и введи код.');
      const reply=await rl.question('После подтверждения нажми Enter (q — отмена): ');
      return reply.trim()==='';
    }});
    console.log(result==='cancelled'?'Отменено. Сессия не изменена.':result==='already-active'?'Устройство уже привязано. Сессия обновлена.':'Устройство привязано. Сессия сохранена.');
  }finally{rl.close();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{
    console.error(error.status===429?'Filmix ограничил запросы. Повтори после Retry-After: '+error.retryAfter+' сек.':'Привязка не завершена. Проверь подтверждение в аккаунте; прежняя сессия сохранена.');
    process.exitCode=1;
  });
}
