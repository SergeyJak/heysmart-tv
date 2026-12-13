import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFxmlXml} from './fxml-xml.mjs';
import {checkSelectedMedia} from './media-transport.mjs';
import {createProviderCooldown,retryAfterSeconds} from './provider-cooldown.mjs';

const ORIGIN='https://fork.filmix.dev';
const MAX_BYTES=512*1024;
const invalid=()=>new Error('Unsupported portal navigation');
export function portalPageUrl(value,deviceId){
  if(typeof value!=='string'||value.length>4096||/[\u0000-\u0020\u007f\\]/.test(value))throw invalid();
  if(!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(deviceId))throw new Error('Invalid local device ID');
  let url;
  try{url=new URL(value,ORIGIN);}catch{throw invalid();}
  if(!['http:','https:'].includes(url.protocol)||url.hostname!=='fork.filmix.dev'||url.port||url.username||url.password||url.hash||!url.pathname.startsWith('/fork/'))throw invalid();
  url.protocol='https:';
  url.searchParams.set('box_mac',deviceId);
  return url.href;
}
async function boundedXml(response){
  if(response.status===429){
    const retryAfter=retryAfterSeconds(response.headers.get('retry-after'));
    await response.body?.cancel().catch(()=>{});
    throw Object.assign(new Error('Portal rate limit'),{status:429,retryAfter});
  }
  if(!response.ok||!response.body)throw new Error('Portal request failed: HTTP '+response.status);
  if(!/^(?:text|application)\/(?:[\w.+-]+\+)?xml(?:\s*;|$)/i.test(response.headers.get('content-type')||''))throw new Error('Unexpected portal content type');
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>MAX_BYTES)throw new Error('Portal XML exceeds limit');
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
export async function requestPortalXml(link,deviceId,fetcher=fetch){
  const target=portalPageUrl(link,deviceId);
  let response;
  try{response=await fetcher(target,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'text/xml, application/xml'}});}
  catch{throw new Error('Portal request failed; no URL logged');}
  const xml=await boundedXml(response);
  return {xml,doc:readFxmlXml(xml,{repairBareAmpersands:true})};
}
export function createCatalogProbe(deviceId,fetcher=fetch,run=fn=>fn()){
  async function get(link){return run(async()=> (await requestPortalXml(link,deviceId,fetcher)).doc);}
  async function home(sessionXml){
    const doc=readFxmlXml(sessionXml);
    if(doc.channels.length!==1||doc.channels[0].title!=='Каталог'||!doc.channels[0].playlist_url)throw new Error('Expected activated catalog entry');
    return get(doc.channels[0].playlist_url);
  }
  async function category(doc,title){
    const matches=doc.channels.filter(c=>c.title===title&&c.playlist_url&&!Object.hasOwn(c,'stream_url'));
    if(matches.length!==1)throw new Error('Unique catalog section not found');
    return get(matches[0].playlist_url);
  }
  async function filmDetails(doc,title){
    const matches=doc.channels.filter(c=>c.title===title&&c.logo_30x30&&c.playlist_url&&!c.stream_url&&!c.search_on);
    if(matches.length!==1)throw new Error('Unique film card not found');
    return get(matches[0].playlist_url);
  }
  async function playbackOptions(doc,title){
    const matches=doc.channels.filter(c=>c.title===title&&c.playlist_url&&!c.stream_url&&!c.search_on);
    if(matches.length!==1)throw new Error('Unique playback option not found');
    return get(matches[0].playlist_url);
  }
  async function search(doc,query){
    if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f\u007f]/.test(query))throw Object.assign(Error('Invalid search query'),{status:400});
    const matches=doc.channels.filter(c=>c.title==='Поиск'&&c.search_on&&c.playlist_url&&!c.stream_url&&!['parser','mb_parser','parse','script','js','local','cors','headers','cookie'].some(k=>Object.hasOwn(c,k)));
    if(matches.length!==1)throw Object.assign(Error('Search unavailable'),{status:404});
    const url=new URL(portalPageUrl(matches[0].playlist_url,deviceId));
    // Legacy FXML search contract: use the advertised endpoint and one GET search parameter.
    // No guessed endpoints, parser execution, alternate hosts or request overrides.
    url.searchParams.set('search',query.trim());
    return get(url.href);
  }
  return {home,category,filmDetails,playbackOptions,search};
}
export function describeCatalog(doc){
  const fields=Object.create(null);let pages=0,streams=0;
  for(const item of doc.channels){
    for(const key of Object.keys(item))fields[key]=(fields[key]||0)+1;
    if(item.playlist_url)pages++;
    if(item.stream_url)streams++;
  }
  const cleanTitle=s=>String(s||'').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,160);
  return {channels:doc.channels.length,fields,pages,streams,titles:doc.channels.slice(0,15).map(c=>cleanTitle(c.title))};
}
// Inspect returned media descriptors without fetching or exposing signed URLs.
export function describeStreams(doc){
  return doc.channels.filter(c=>typeof c.stream_url==='string'&&c.stream_url.trim()).map(c=>{
    const value=c.stream_url.trim();
    const label=String(c.title||'').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,160);
    const result={title:label,protocol:'unknown',format:'unknown',query:false,fragment:false,plainUrl:false,providerOrigin:false};
    if(value.length>16384||/[\u0000-\u0020\u007f\\]/.test(value)||/https?:\/\//i.test(value.replace(/^https?:\/\//i,'')))return result;
    let u;try{u=new URL(value);}catch{return result;}
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return result;
    result.protocol=u.protocol.slice(0,-1);
    result.query=Boolean(u.search);result.fragment=Boolean(u.hash);
    result.plainUrl=!u.hash;
    result.providerOrigin=u.origin===ORIGIN;
    const match=/\.(m3u8|mpd|mp4|m4v|webm|mkv|ts|mov)$/i.exec(u.pathname);
    if(match)result.format=match[1].toLowerCase();
    return result;
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const dir=join(homedir(),'.config','heysmart-cinema-lab');
    const device=(await readFile(join(dir,'device-id'),'utf8')).trim();
    const session=await readFile(join(dir,'session.xml'),'utf8');
    const provider=createProviderCooldown(dir);
    const probe=createCatalogProbe(device,fetch,provider.run);
    const home=await probe.home(session);
    console.log(JSON.stringify({home:describeCatalog(home)},null,2));
    if(['--films','--details','--options','--transport'].includes(process.argv[2])){
      const films=await probe.category(home,'Фильмы');
      console.log(JSON.stringify({films:describeCatalog(films)},null,2));
      if(['--details','--options','--transport'].includes(process.argv[2])){
        const title=process.argv[3]||films.channels.find(c=>c.logo_30x30&&c.playlist_url&&!c.stream_url&&!c.search_on)?.title;
        if(!title)throw new Error('No film card found');
        const details=await probe.filmDetails(films,title);
        console.log(JSON.stringify({details:describeCatalog(details)},null,2));
        if(['--options','--transport'].includes(process.argv[2])){
          const choice=process.argv[4]||(details.channels.length===1?details.channels[0].title:null);
          if(!choice)throw new Error('Specify a unique playback option title');
          const options=await probe.playbackOptions(details,choice);
          console.log(JSON.stringify({options:describeCatalog(options),media:describeStreams(options)},null,2));
          if(process.argv[2]==='--transport')console.log(JSON.stringify({transport:await provider.run(()=>checkSelectedMedia(options,process.argv[5]||'720p'))},null,2));
        }
      }
    }
  }catch(error){console.error('Catalog probe failed: '+(error.code?'Local session files unavailable':error.message+(error.status===429?' (Retry-After: '+error.retryAfter+'s)':'')));process.exitCode=1;}
}
