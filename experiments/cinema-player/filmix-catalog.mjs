import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {createPlayerLab} from './lab.mjs';
import {createCatalogProbe,requestPortalXml} from './catalog-probe.mjs';
import {prepareMediaUrl} from './media-transport.mjs';
import {createProviderCooldown} from './provider-cooldown.mjs';
import {createFilmCatalogSession} from './catalog-session.mjs';
import {createBindingFlow,saveSession} from './filmix-bind.mjs';

export function createPrivateCatalog({device,session,provider,fetcher=fetch,resolve}){
  return createFilmCatalogSession(createCatalogProbe(device,fetcher,provider.run),session,{
    prepareMedia:(doc,title)=>provider.run(()=>prepareMediaUrl(doc,title,resolve))
  });
}

async function main(){
  const dir=join(homedir(),'.config','heysmart-cinema-lab');
  const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
  const session=await readFile(join(dir,'session.xml'),'utf8').catch(error=>{if(error.code==='ENOENT')return '<channels/>';throw error;});
  const provider=createProviderCooldown(dir);
  const catalog=createPrivateCatalog({device,session,provider});
  const binding=createBindingFlow({device,exclusive:catalog.runExclusive,
    request:(...args)=>provider.run(()=>requestPortalXml(...args)),
    save:async xml=>{await saveSession(dir,xml);catalog.replaceSession(xml);}
  });
  const key=randomBytes(32).toString('hex');
  const server=createPlayerLab({preview:{key,catalog,binding,provider}});
  server.on('error',()=>{console.error('Private catalog cannot bind to port 8898');process.exitCode=1;});
  server.listen(8898,'127.0.0.1',()=>{
    console.log('Private film catalog: http://127.0.0.1:8898/open/'+key);
    console.log('Open via existing SSH tunnel; do not share the link. Stop with Ctrl+C.');
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Private catalog failed: activated local session required');process.exitCode=1;});
