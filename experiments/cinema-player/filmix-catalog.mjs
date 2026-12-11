import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createPlayerLab} from './lab.mjs';
import {createCatalogProbe} from './catalog-probe.mjs';
import {createFilmCatalogSession} from './catalog-session.mjs';
import {createBindingFlow,saveSession} from './filmix-bind.mjs';

async function main(){
  const dir=join(homedir(),'.config','heysmart-cinema-lab');
  const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
  const session=await readFile(join(dir,'session.xml'),'utf8').catch(error=>{if(error.code==='ENOENT')return '<channels/>';throw error;});
  const cooldownPath=join(dir,'cooldown.json');
  let initialBlockedUntil=0;
  try{
    const stored=JSON.parse(await readFile(cooldownPath,'utf8'));
    if(!Number.isSafeInteger(stored.blockedUntil)||stored.blockedUntil<0)throw new Error('Invalid cooldown file');
    initialBlockedUntil=stored.blockedUntil;
  }catch(error){if(error.code!=='ENOENT')throw error;}
  async function persistCooldown(blockedUntil){
    const tmp=join(dir,'.cooldown-'+randomBytes(12).toString('hex'));
    try{
      await writeFile(tmp,JSON.stringify({blockedUntil}),{mode:0o600,flag:'wx'});
      await rename(tmp,cooldownPath);
    }finally{await unlink(tmp).catch(()=>{});}
  }
  const catalog=createFilmCatalogSession(createCatalogProbe(device),session,{initialBlockedUntil,persistCooldown});
  const binding=createBindingFlow({device,exclusive:catalog.runExclusive,save:async xml=>{await saveSession(dir,xml);catalog.replaceSession(xml);}});
  const key=randomBytes(32).toString('hex');
  const server=createPlayerLab({preview:{key,catalog,binding}});
  server.on('error',()=>{console.error('Private catalog cannot bind to port 8898');process.exitCode=1;});
  server.listen(8898,'127.0.0.1',()=>{
    console.log('Private film catalog: http://127.0.0.1:8898/open/'+key);
    console.log('Open via existing SSH tunnel; do not share the link. Stop with Ctrl+C.');
  });
}
main().catch(()=>{console.error('Private catalog failed: activated local session required');process.exitCode=1;});
