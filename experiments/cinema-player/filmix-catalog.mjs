import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createPlayerLab} from './lab.mjs';
import {createCatalogProbe} from './catalog-probe.mjs';
import {createFilmCatalogSession} from './catalog-session.mjs';

async function main(){
  const dir=join(homedir(),'.config','heysmart-cinema-lab');
  const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
  const session=await readFile(join(dir,'session.xml'),'utf8');
  const catalog=createFilmCatalogSession(createCatalogProbe(device),session);
  const key=randomBytes(32).toString('hex');
  const server=createPlayerLab({preview:{key,catalog}});
  server.on('error',()=>{console.error('Private catalog cannot bind to port 8898');process.exitCode=1;});
  server.listen(8898,'127.0.0.1',()=>{
    console.log('Private film catalog: http://127.0.0.1:8898/open/'+key);
    console.log('Open via existing SSH tunnel; do not share the link. Stop with Ctrl+C.');
  });
}
main().catch(()=>{console.error('Private catalog failed: activated local session required');process.exitCode=1;});
