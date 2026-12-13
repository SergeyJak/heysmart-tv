// Private, single-user, on-demand film browser. Never accepts raw provider URLs from HTTP clients.
import {randomBytes} from 'node:crypto';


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
const quality=c=>/^(?:FullHD \(1080\)|720p|480p|360p|2160p|4K(?: UHD)?)$/i.test(c.title)&&c.stream_url;
const sections=new Set(['Фильмы','Сериалы','Мультфильмы','Мультсериалы','Последние добавления','4K UHD контент','1080 HD контент','Подборки']);
// Only plain HTTPS image descriptors from catalog fields; no provider HTML, credentials or URLs with query tokens.
export function posterUrl(value){
  if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\u007f\\]/.test(value))return '';
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||!/\.(?:jpg|jpeg|png|webp)$/i.test(u.pathname)||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)||/(?:^|\.)(?:localhost|local|internal|test|invalid|onion)$/i.test(u.hostname))return '';
    return u.href;
  }catch{return '';}
}
export function createFilmCatalogSession(probe,sessionXml,{prepareMedia=async()=>{throw Error('Missing media preparation');},now=Date.now,initialBlockedUntil=0,persistCooldown=async()=>{}}={}){
  const entries=new Map(),pages=new Map(),searchPages=new Map();
  let first=null,rootPage=null,rootDoc=null,filmsDoc=null,busy=false,blockedUntil=Number.isSafeInteger(initialBlockedUntil)&&initialBlockedUntil>0?initialBlockedUntil:0;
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
      if(error.status===429){
        const seconds=Number(error.retryAfter);
        const duration=Number.isFinite(seconds)&&seconds>0?Math.ceil(seconds):3600;
        const deadline=now()+duration*1000;
        blockedUntil=Math.max(blockedUntil,Number.isSafeInteger(deadline)?deadline:Number.MAX_SAFE_INTEGER);
        await persistCooldown(blockedUntil);
      }
      throw error;
    }finally{busy=false;}
  }
  function page(doc,kind,title,filmTitle){
    const items=[];
    for(const c of doc.channels){
      if(kind==='sections'&&!(sections.has(c.title)&&hasPage(c)))continue;
      if(kind==='films'&&!(hasPage(c)&&c.logo_30x30))continue;
      if(kind==='browse'&&!(hasPage(c)||quality(c)))continue;
      if(kind==='voices'&&!(hasPage(c)&&c.title&&c.title!=='..'))continue;
      if(kind==='quality'&&!quality(c))continue;
      if(c.title==='..')continue;
      if(!c.title)continue;
      if(entries.size>=4000)throw new Error('Catalog session capacity reached; restart private session');
      const id=randomBytes(16).toString('hex');
      const playable=Boolean(quality(c));
      entries.set(id,{doc,kind,title:c.title,filmTitle:filmTitle||c.title,playable});
      const item={id,title:clean(c.title),description:descriptionText(c.description,kind==='films'||kind==='browse'?320:180),action:playable?'play':'page'};
      const poster=posterUrl(c.poster)||posterUrl(c.logo_30x30);if(poster)item.poster=poster;
      items.push(item);
    }
    return {kind,title:clean(title),items};
  }
  async function home(){
    if(first)return first;
    return operation(async()=>{
      const root=rootDoc||await probe.home(sessionXml);rootDoc=root;
      filmsDoc=filmsDoc||await probe.category(root,'Фильмы');
      first=page(filmsDoc,'films','Фильмы');
      return first;
    });
  }
  async function categories(){
    if(rootPage)return rootPage;
    return operation(async()=>{
      rootDoc=rootDoc||await probe.home(sessionXml);
      rootPage=page(rootDoc,'sections','Категории');
      return rootPage;
    });
  }
  async function search(query){
    if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f\u007f]/.test(query))throw Object.assign(Error('Invalid search query'),{status:400});
    const term=query.trim();
    blocked();
    if(searchPages.has(term))return searchPages.get(term);
    return operation(async()=>{
      rootDoc=rootDoc||await probe.home(sessionXml);
      const doc=await probe.search(rootDoc,term);
      const result=page(doc,'browse','Поиск: '+term);
      if(searchPages.size>=20)searchPages.delete(searchPages.keys().next().value);
      searchPages.set(term,result);
      return result;
    });
  }
  async function navigate(id){
    if(pages.has(id))return pages.get(id);
    const entry=entries.get(id);
    if(!entry||entry.playable||entry.kind==='quality')throw Object.assign(new Error('Раздел не найден.'),{status:404});
    return operation(async()=>{
      let doc,kind,title,filmTitle;
      if(entry.kind==='sections'){
        doc=entry.title==='Фильмы'
          ? (filmsDoc=filmsDoc||await probe.category(entry.doc,entry.title))
          : await probe.category(entry.doc,entry.title);
        kind='browse';title=entry.title;
      }else if(entry.kind==='films'){
        doc=await probe.filmDetails(entry.doc,entry.title);kind=doc.channels.some(quality)?'quality':'voices';title=entry.filmTitle;filmTitle=entry.filmTitle;
      }else if(entry.kind==='voices'){
        doc=await probe.playbackOptions(entry.doc,entry.title);kind=doc.channels.some(quality)?'quality':'browse';title=(kind==='quality'?'Качество · ':'')+entry.filmTitle;filmTitle=entry.filmTitle;
      }else{
        doc=await probe.category(entry.doc,entry.title);kind=doc.channels.some(quality)?'quality':'browse';title=entry.title;filmTitle=entry.filmTitle===entry.title?entry.title:entry.filmTitle+' · '+entry.title;
      }
      const p=page(doc,kind,title,filmTitle);
      pages.set(id,p);
      return p;
    });
  }
  async function play(id){
    const entry=entries.get(id);
    if(!entry||!entry.playable)throw Object.assign(new Error('Видео не найдено.'),{status:404});
    return operation(async()=>{
      const url=await prepareMedia(entry.doc,entry.title);
      return {id,title:clean(entry.filmTitle),description:clean(entry.title),sources:[{label:clean(entry.title),url:url.href}]};
    });
  }
  function replaceSession(xml){sessionXml=xml;first=null;rootPage=null;rootDoc=null;filmsDoc=null;entries.clear();pages.clear();searchPages.clear();}
  return {home,categories,search,navigate,play,replaceSession,runExclusive:operation};
}
