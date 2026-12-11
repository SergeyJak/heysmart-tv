// Private, single-user, on-demand film browser. Never accepts raw provider URLs from HTTP clients.
import {randomBytes} from 'node:crypto';
import {mediaHttpsUrl,probeMediaHttps} from './media-transport.mjs';

const clean=(value,max=200)=>String(value||'').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,max);
// Provider descriptions contain HTML/CSS. Extract text only, never render provider markup.
export function descriptionText(value,max=320){
  const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…',laquo:'«',raquo:'»'};
  let text=String(value||'').slice(0,65536)
    .replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
    .replace(/<(style|script|noscript|template|iframe|object|svg)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ')
    .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g,' ')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi,(whole,name)=>{
      if(name[0]==='#'){
        const n=name[1].toLowerCase()==='x'?parseInt(name.slice(2),16):Number(name.slice(1));
        return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):' ';
      }
      return Object.hasOwn(entities,name.toLowerCase())?entities[name.toLowerCase()]:' ';
    });
  // Encoded tags are also kept out of the visible text; textContent remains the render boundary.
  return clean(text.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim(),max).trim();
}
const hasPage=c=>c.playlist_url&&!c.stream_url&&!c.search_on;
const quality=c=>/^(?:FullHD \(1080\)|720p|480p)$/.test(c.title)&&c.stream_url;
export function createFilmCatalogSession(probe,sessionXml,{checkMedia=probeMediaHttps,now=Date.now}={}){
  const entries=new Map(),pages=new Map();
  let first=null,busy=false,blockedUntil=0;
  function blocked(){
    const remaining=Math.ceil((blockedUntil-now())/1000);
    if(remaining>0)throw Object.assign(new Error('Сервер ограничил запросы. Повторите позже.'),{status:429,retryAfter:remaining});
  }
  async function operation(fn){
    blocked();
    if(busy)throw Object.assign(new Error('Запрос уже выполняется.'),{status:409});
    busy=true;
    try{return await fn();}
    catch(error){
      if(error.status===429)blockedUntil=now()+Math.max(1,error.retryAfter||3600)*1000;
      throw error;
    }finally{busy=false;}
  }
  function page(doc,kind,title,filmTitle){
    const items=[];
    for(const c of doc.channels){
      if(kind==='films'&&!(hasPage(c)&&c.logo_30x30))continue;
      if(kind==='voices'&&!(hasPage(c)&&c.title&&c.title!=='..'))continue;
      if(kind==='quality'&&!quality(c))continue;
      if(!c.title)continue;
      if(entries.size>=4000)throw new Error('Catalog session capacity reached; restart private session');
      const id=randomBytes(16).toString('hex');
      entries.set(id,{doc,kind,title:c.title,filmTitle:filmTitle||c.title});
      items.push({id,title:clean(c.title),description:descriptionText(c.description,kind==='films'?320:180),action:kind==='quality'?'play':'page'});
    }
    return {kind,title:clean(title),items};
  }
  async function home(){
    if(first)return first;
    return operation(async()=>{
      const root=await probe.home(sessionXml);
      const films=await probe.category(root,'Фильмы');
      first=page(films,'films','Фильмы');
      return first;
    });
  }
  async function navigate(id){
    if(pages.has(id))return pages.get(id);
    const entry=entries.get(id);
    if(!entry||entry.kind==='quality')throw Object.assign(new Error('Раздел не найден.'),{status:404});
    return operation(async()=>{
      const doc=entry.kind==='films'?await probe.filmDetails(entry.doc,entry.title):await probe.playbackOptions(entry.doc,entry.title);
      const p=page(doc,entry.kind==='films'?'voices':'quality',entry.kind==='films'?entry.filmTitle:'Качество · '+entry.filmTitle,entry.filmTitle);
      pages.set(id,p);
      return p;
    });
  }
  async function play(id){
    const entry=entries.get(id);
    if(!entry||entry.kind!=='quality')throw Object.assign(new Error('Видео не найдено.'),{status:404});
    return operation(async()=>{
      const result=await checkMedia(entry.doc,entry.title);
      if(result.status===429)throw Object.assign(new Error('Видеосервер ограничил запросы.'),{status:429,retryAfter:result.retryAfter||3600});
      if(result.status!==200||result.contentType!=='video/mp4')throw Object.assign(new Error('HTTPS-видео недоступно.'),{status:502});
      const url=mediaHttpsUrl(entry.doc,entry.title);
      return {id,title:clean(entry.filmTitle),description:clean(entry.title),sources:[{label:clean(entry.title),url:url.href}]};
    });
  }
  function replaceSession(xml){sessionXml=xml;first=null;entries.clear();pages.clear();}
  return {home,navigate,play,replaceSession,runExclusive:operation};
}
