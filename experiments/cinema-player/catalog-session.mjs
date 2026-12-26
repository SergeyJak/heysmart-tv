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
// Prefer actual image descriptors supplied with the row, not guessed CDN paths.
// A description image is considered only on the same origin as a valid thumbnail.
export function posterDescriptors(row){
  const thumbnail=posterUrl(row.logo_30x30);
  const explicit=posterUrl(row.poster);
  if(explicit)return {poster:explicit};
  if(thumbnail){
    const html=String(row.description||'').slice(0,65536).replace(/<!--[\s\S]*?(?:-->|$)/g,'').replace(/<(style|script|noscript|template|iframe|object|svg)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');
    for(const match of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)){
      const attrs=match[1];
      for(const field of ['data-src','src']){
        const attr=new RegExp('(?:^|\\s)'+field+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(attrs);
        const candidate=posterUrl(attr?.[1]??attr?.[2]);
        if(candidate&&candidate!==thumbnail&&new URL(candidate).origin===new URL(thumbnail).origin)return {poster:candidate};
      }
    }
    return {poster:thumbnail};
  }
  return {};
}
// The parser accepts at most 500 rows per document. Home and Categories stay available for Back.
const MAX_CARDS=4000, MAX_PAGES=64, MAX_SEARCHES=20;
// Only explicitly recognizable audio labels qualify for skipping a navigation level.
// The generic "voices" fallback also covers unclassified film detail pages, including seasons.
function isAudioRow(row){
  return hasPage(row)&&/^(?:дубляж|дублированн(?:ый|ая|ое)|озвучка|многоголос(?:ый|ая|ое)|двухголос(?:ый|ая|ое)|одноголос(?:ый|ая|ое)|закадров(?:ый|ая|ое)|профессиональн(?:ый|ая|ое)|любительск(?:ий|ая|ое)|оригинал(?:ьная дорожка)?|авторск(?:ий|ая|ое))(?=$|[\s\[(:·-])/iu.test(String(row.title||'').trim());
}
function audioPage(doc){
  const rows=doc.channels.filter(row=>row.title!=='..');
  return rows.length>0&&rows.every(isAudioRow);
}
function childKind(doc,fallback){
  if(audioPage(doc))return 'voices';
  if(!doc.channels.some(quality))return fallback;
  return doc.channels.some(row=>row.title&&row.title!=='..'&&hasPage(row))?'browse':'quality';
}
export function createFilmCatalogSession(probe,sessionXml,{prepareMedia=async()=>{throw Error('Missing media preparation');},now=Date.now,initialBlockedUntil=0,persistCooldown=async()=>{}}={}){
  const entries=new Map(),pages=new Map();
  let rootDoc=null,filmsDoc=null,busy=false,blockedUntil=Number.isSafeInteger(initialBlockedUntil)&&initialBlockedUntil>0?initialBlockedUntil:0;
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
  function cached(key){
    const result=pages.get(key);
    if(result){
      pages.delete(key);
      pages.set(key,result);
    }
    return result;
  }
  function evict(key){
    for(const item of pages.get(key).items)entries.delete(item.id);
    pages.delete(key);
  }
  function page(key,doc,kind,title,filmTitle){
    const items=[], rows=[];
    if(doc.channels.length>500)throw Error('Too many FXML items');
    for(const c of doc.channels){
      if(kind==='sections'&&!(sections.has(c.title)&&hasPage(c)))continue;
      if(kind==='films'&&!(hasPage(c)&&c.logo_30x30))continue;
      if(kind==='browse'&&!(hasPage(c)||quality(c)))continue;
      if(kind==='voices'&&!(hasPage(c)&&c.title&&c.title!=='..'))continue;
      if(kind==='quality'&&!quality(c))continue;
      if(c.title==='..')continue;
      if(!c.title)continue;
      const id=randomBytes(16).toString('hex');
      const playable=Boolean(quality(c));
      rows.push({row:c,kind,filmTitle:filmTitle||c.title,playable,owner:key});
      const item={id,title:clean(c.title),description:descriptionText(c.description,kind==='films'||kind==='browse'?320:180),action:playable?'play':'page'};
      Object.assign(item,posterDescriptors(c));
      items.push(item);
    }
    const result={pageId:randomBytes(16).toString('hex'),kind,title:clean(title),items};
    if(kind==='voices'&&audioPage(doc))result.audioChoices=true;
    // Stage the complete page before changing either index. All eviction and insertion is synchronous.
    if(key.startsWith('search:')){
      const searches=[...pages.keys()].filter(k=>k.startsWith('search:'));
      if(searches.length>=MAX_SEARCHES)evict(searches[0]);
    }
    for(const oldest of pages.keys()){
      if(pages.size<MAX_PAGES&&entries.size+items.length<=MAX_CARDS)break;
      if(oldest!=='home'&&oldest!=='sections')evict(oldest);
    }
    items.forEach((item,i)=>entries.set(item.id,rows[i]));
    pages.set(key,result);
    return result;
  }
  async function home(){
    const existing=cached('home');
    if(existing)return existing;
    return operation(async()=>{
      const root=rootDoc||await probe.home(sessionXml);rootDoc=root;
      filmsDoc=filmsDoc||await probe.category(root,'Фильмы');
      return page('home',filmsDoc,'films','Фильмы');
    });
  }
  async function categories(){
    const existing=cached('sections');
    if(existing)return existing;
    return operation(async()=>{
      rootDoc=rootDoc||await probe.home(sessionXml);
      return page('sections',rootDoc,'sections','Категории');
    });
  }
  async function search(query){
    if(typeof query!=='string'||query.trim().length<2||query.length>100||/[\u0000-\u001f\u007f]/.test(query))throw Object.assign(Error('Invalid search query'),{status:400});
    const term=query.trim();
    blocked();
    const key='search:'+term, existing=cached(key);
    if(existing)return existing;
    return operation(async()=>{
      rootDoc=rootDoc||await probe.home(sessionXml);
      const doc=await probe.search(rootDoc,term);
      const result=page(key,doc,'browse','Поиск: '+term);
      result.searchQuery=term;
      return result;
    });
  }
  async function navigate(id){
    const entry=entries.get(id);
    if(!entry||entry.playable||entry.kind==='quality')throw Object.assign(new Error('Раздел не найден.'),{status:404});
    cached(entry.owner);
    const existing=cached(id);
    if(existing)return existing;
    return operation(async()=>{
      // Keep the private row behind the opaque card ID. The existing probe still validates its URL.
      const selected={channels:[entry.row]}, name=entry.row.title;
      let doc,kind,title,filmTitle;
      if(entry.kind==='sections'){
        doc=name==='Фильмы'
          ? (filmsDoc=filmsDoc||await probe.category(selected,name))
          : await probe.category(selected,name);
        kind='browse';title=name;
      }else if(entry.kind==='films'){
        doc=await probe.filmDetails(selected,name);kind=childKind(doc,'voices');title=entry.filmTitle;filmTitle=entry.filmTitle;
      }else if(entry.kind==='voices'){
        doc=await probe.playbackOptions(selected,name);kind=childKind(doc,'browse');title=(kind==='quality'?'Качество · ':'')+entry.filmTitle;filmTitle=entry.filmTitle;
      }else{
        doc=await probe.category(selected,name);kind=childKind(doc,'browse');title=name;filmTitle=entry.filmTitle===name?name:entry.filmTitle+' · '+name;
      }
      return page(id,doc,kind,title,filmTitle);
    });
  }
  async function play(id){
    const entry=entries.get(id);
    if(!entry||!entry.playable)throw Object.assign(new Error('Видео не найдено.'),{status:404});
    cached(entry.owner);
    return operation(async()=>{
      const url=await prepareMedia({channels:[entry.row]},entry.row.title);
      return {id,title:clean(entry.filmTitle),description:clean(entry.row.title),sources:[{label:clean(entry.row.title),url:url.href}]};
    });
  }
  function replaceSession(xml){sessionXml=xml;rootDoc=null;filmsDoc=null;entries.clear();pages.clear();}
  function retainedPageIds(){return [...pages.values()].map(result=>result.pageId);}
  return {home,categories,search,navigate,play,replaceSession,retainedPageIds,runExclusive:operation};
}
