import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createPlayerLab} from './lab.mjs';
import {createCatalogProbe} from './catalog-probe.mjs';
import {mediaHttpsUrl,probeMediaHttps} from './media-transport.mjs';

export async function buildPreviewItem(doc,title,probe=probeMediaHttps){
  const sources=[];
  for(const label of ['720p','FullHD (1080)','480p']){
    if(!doc.channels.some(c=>c.title===label&&c.stream_url))continue;
    try{
      const url=mediaHttpsUrl(doc,label);
      const result=await probe(doc,label);
      if(result.status===200&&result.contentType==='video/mp4')sources.push({label,url:url.href});
    }catch{/* Skip unsupported or unavailable descriptors. */}
  }
  if(!sources.length)throw new Error('No verified HTTPS MP4 source available');
  return {id:'private-film-preview',title,description:'Проверка воспроизведения',sources};
}
async function main(){
  const title=process.argv[2];
  if(!title)throw new Error('Specify a film title');
  const dir=join(homedir(),'.config','heysmart-cinema-lab');
  const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
  const session=await readFile(join(dir,'session.xml'),'utf8');
  const catalog=createCatalogProbe(device);
  const home=await catalog.home(session);
  const films=await catalog.category(home,'Фильмы');
  const details=await catalog.filmDetails(films,title);
  const choice=process.argv[3]||(details.channels.length===1?details.channels[0].title:null);
  if(!choice)throw new Error('Specify a unique playback option title');
  const options=await catalog.playbackOptions(details,choice);
  const item=await buildPreviewItem(options,title);
  const key=randomBytes(32).toString('hex');
  const port=8898;
  const server=createPlayerLab({preview:{key,items:[item]}});
  server.on('error',()=>{console.error('Private preview cannot bind to loopback port 8898');process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{
    console.log('Verified HTTPS qualities: '+item.sources.map(s=>s.label).join(', '));
    console.log('Open via SSH tunnel (private link; do not share):');
    console.log('http://127.0.0.1:'+port+'/open/'+key);
    console.log('Stop with Ctrl+C');
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error('Private preview failed: check activated session, selected film and HTTPS media availability.');process.exitCode=1;});
}
