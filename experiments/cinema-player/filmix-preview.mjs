import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createPlayerLab} from './lab.mjs';
import {createCatalogProbe} from './catalog-probe.mjs';
import {mediaHttpsUrl,probeMediaHttps,checkSelectedMedia} from './media-transport.mjs';
import {createProviderCooldown} from './provider-cooldown.mjs';

export async function buildPreviewItem(doc,title,probe=probeMediaHttps){
  const sources=[];
  for(const label of ['720p','FullHD (1080)','480p']){
    if(!doc.channels.some(c=>c.title===label&&c.stream_url))continue;
    let url;
    try{url=mediaHttpsUrl(doc,label);}catch{continue;}
    const result=await checkSelectedMedia(doc,label,probe);
    if(result.status===200&&result.contentType==='video/mp4')sources.push({label,url:url.href});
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
  const provider=createProviderCooldown(dir);
  const catalog=createCatalogProbe(device,fetch,provider.run);
  const home=await catalog.home(session);
  const films=await catalog.category(home,'Фильмы');
  const details=await catalog.filmDetails(films,title);
  const choice=process.argv[3]||(details.channels.length===1?details.channels[0].title:null);
  if(!choice)throw new Error('Specify a unique playback option title');
  const options=await catalog.playbackOptions(details,choice);
  const item=await buildPreviewItem(options,title,(doc,label)=>provider.run(()=>checkSelectedMedia(doc,label)));
  const key=randomBytes(32).toString('hex');
  const port=8898;
  const server=createPlayerLab({preview:{key,items:[item],provider}});
  server.on('error',()=>{console.error('Private preview cannot bind to loopback port 8898');process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>{
    console.log('Verified HTTPS qualities: '+item.sources.map(s=>s.label).join(', '));
    console.log('Open via SSH tunnel (private link; do not share):');
    console.log('http://127.0.0.1:'+port+'/open/'+key);
    console.log('Stop with Ctrl+C');
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(error=>{console.error(error.status===429?'Private preview paused. Retry-After: '+error.retryAfter+'s':'Private preview unavailable.');process.exitCode=1;});
}
