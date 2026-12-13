import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createPrivateCatalog} from './filmix-catalog.mjs';
import {createPlayerLab} from './lab.mjs';

const page = (title, next) => ({title, playlist_url:'/fork/'+next});
const stream = name => ({title:'720p', stream_url:'https://media.example/'+name+'.mp4'});
function xml(rows) {
  return '<channels>'+rows.map(row=>'<channel>'+Object.entries(row)
    .map(([key,value])=>'<'+key+'>'+value+'</'+key+'>').join('')+'</channel>').join('')+'</channels>';
}
async function openCatalog(t, respond, films=[]) {
  const requests=[], media=[];
  const provider={run:fn=>fn(),assertReady:async()=>{}};
  const catalog=createPrivateCatalog({
    device:'02:00:00:00:00:01', session:xml([page('Каталог','home')]), provider,
    fetcher:async url=>{
      const target=new URL(url);
      const name=target.pathname.slice('/fork/'.length);
      requests.push(name);
      const rows=name==='home'?[page('Фильмы','films'),{...page('Поиск','search'),search_on:'Введите название'}]
        :name==='films'?films:respond(name,target.searchParams.get('search'));
      return rows instanceof Response?rows:new Response(xml(rows),{headers:{'content-type':'text/xml'}});
    },
    resolve:async host=>{media.push(host);return [{address:'8.8.8.8',family:4}];}
  });
  const key='f'.repeat(64);
  const server=createPlayerLab({preview:{key,catalog,provider}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const get=async path=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+path,{headers:{cookie:'cinema_preview='+key}});
    return {status:response.status,body:await response.json(),retry:response.headers.get('retry-after')};
  };
  const home=(await get('/catalog.json')).body.page;
  return {home,requests,media,search:q=>get('/catalog/search?q='+encodeURIComponent(q)),
    navigate:id=>get('/catalog/page/'+id),play:id=>get('/catalog/play/'+id)};
}

test('selected rows survive duplicate labels through mixed episode, audio and quality pages',async t=>{
  const api=await openCatalog(t,name=>{
    switch(name){
      case 'search':return [page('Остров','first'),page('Остров','second')];
      case 'second':return [page('Сезон 1','season')];
      case 'season':return [page('Серия 1','episode')];
      case 'episode':return [stream('direct'),page('Дубляж','audio')];
      case 'audio':return [stream('one'),stream('two')];
      default:assert.fail('Wrong selected row: '+name);
    }
  });
  const result=await api.search('Остров');
  assert.equal(result.status,200);
  assert.deepEqual((await api.search('Остров')).body.items,result.body.items);
  let next=await api.navigate(result.body.items[1].id);
  assert.equal(next.status,200);
  next=await api.navigate(next.body.items[0].id);
  next=await api.navigate(next.body.items[0].id);
  assert.deepEqual(next.body.items.map(item=>item.action),['play','page']);
  const audio=await api.navigate(next.body.items[1].id);
  assert.deepEqual(api.requests,['home','films','search','second','season','episode','audio']);
  assert.equal(api.media.length,0);
  assert.equal((await api.play(next.body.items[0].id)).body.sources[0].url,'https://media.example/direct.mp4');
  const selected=await api.play(audio.body.items[1].id);
  assert.equal(selected.status,200);
  assert.equal(selected.body.sources[0].url,'https://media.example/two.mp4');
  assert.equal(selected.body.title,'Остров · Сезон 1 · Серия 1 · Дубляж');
});

test('a mixed film detail and a mixed voice page both expose navigation alongside play',async t=>{
  const films=['Direct','Voices'].map(name=>({...page(name,name),logo_30x30:'cover'}));
  const api=await openCatalog(t,name=>{
    if(name==='Direct')return [stream('film'),page('Voice','voice')];
    if(name==='Voices')return [page('Voice','voice')];
    assert.equal(name,'voice');
    return [stream('voice'),page('More','more')];
  },films);
  const details=await api.navigate(api.home.items[0].id);
  assert.deepEqual(details.body.items.map(i=>i.action),['play','page']);
  const voices=await api.navigate(api.home.items[1].id);
  assert.equal(voices.body.kind,'voices');
  const voice=await api.navigate(voices.body.items[0].id);
  assert.deepEqual(voice.body.items.map(i=>i.action),['play','page']);
});

test('long search sessions keep recent cards usable and reject expired cards locally',async t=>{
  const api=await openCatalog(t,(name,term)=>name==='search'?
    Array.from({length:200},(_,i)=>page(term+' '+i,'movie')):[stream('selected')]);
  const first=(await api.search('term0')).body;
  let previous,recent;
  for(let i=1;i<=32;i++){
    previous=recent;recent=await api.search('term'+i);
    assert.equal(recent.status,200,'search '+i);
    assert.equal(recent.body.items.length,200);
  }
  const before=api.requests.length;
  assert.equal((await api.search('term32')).body.items[0].id,recent.body.items[0].id);
  const stale=await api.navigate(first.items[0].id);
  assert.equal(stale.status,404);
  assert.ok(!stale.body.retainedPageIds.includes(first.pageId));
  assert.ok(stale.body.retainedPageIds.includes(previous.body.pageId));
  assert.ok(stale.body.retainedPageIds.includes(api.home.pageId));
  assert.equal(api.requests.length,before);
  assert.equal((await api.navigate(previous.body.items[0].id)).status,200);
});

test('search 429 blocks even cached queries and navigation without follow-up portal requests',async t=>{
  const api=await openCatalog(t,(name,q)=>q==='limited'?
    new Response('',{status:429,headers:{'retry-after':'3600'}}):[page('Film','details')]);
  const result=await api.search('film');
  const limit=await api.search('limited');
  assert.equal(limit.status,429);assert.equal(limit.retry,'3600');
  const before=api.requests.length;
  assert.equal((await api.search('film')).status,429);
  assert.equal((await api.navigate(result.body.items[0].id)).status,429);
  assert.equal(api.requests.length,before);
});

test('small search results and empty child pages obey separate cache limits',async t=>{
  const api=await openCatalog(t,(name,term)=>name==='search'?
    Array.from({length:70},(_,i)=>page(term+' '+i,'empty')):[]);
  const first=await api.search('term0');
  let recent;
  for(let i=1;i<=20;i++)recent=await api.search('term'+i);
  assert.equal((await api.navigate(first.body.items[0].id)).status,404);
  for(const item of recent.body.items){
    const child=await api.navigate(item.id);
    assert.equal(child.status,200);
    assert.ok(child.body.retainedPageIds.length<=64);
  }
  const count=api.requests.length;
  assert.equal((await api.search('term20')).body.pageId,recent.body.pageId);
  assert.equal((await api.navigate(recent.body.items.at(-1).id)).status,200);
  assert.equal(api.requests.length,count);
});

test('selected rows still pass through portal and media URL validation',async t=>{
  const api=await openCatalog(t,()=>[
    {title:'Film',playlist_url:'https://catalog.example/fork/movie'},page('Film','movie'),
    {title:'720p',stream_url:'https://media.example/notes.txt'},stream('movie')
  ]);
  const result=await api.search('Film');
  const before=api.requests.length;
  assert.equal((await api.navigate(result.body.items[0].id)).status,502);
  assert.equal((await api.play(result.body.items[2].id)).status,502);
  assert.equal(api.requests.length,before);
  assert.equal(api.media.length,0);
});

test('only recognizable pure audio pages can be selected automatically, including search and episode details',async t=>{
  const api=await openCatalog(t,name=>{
    if(name==='search')return [page('Film','film'),page('Series','series'),page('Mixed','mixed')];
    if(name==='film'||name==='episode')return [page('Дубляж [1080, Чистый звук]','dub'),page('Многоголосый [720]','multi')];
    if(name==='series')return [page('Сезон 1','season')];
    if(name==='season')return [page('Серия 1','episode')];
    if(name==='mixed')return [page('Дубляж','dub'),page('Серия 2','episode')];
    if(name==='dub'||name==='multi')return [stream(name)];
    assert.fail(name);
  });
  const result=(await api.search('Film')).body;
  const audio=(await api.navigate(result.items[0].id)).body;
  assert.equal(audio.kind,'voices');assert.equal(audio.audioChoices,true);
  assert.deepEqual(audio.items.map(i=>i.title),['Дубляж [1080, Чистый звук]','Многоголосый [720]']);
  let series=(await api.navigate(result.items[1].id)).body;
  assert.notEqual(series.audioChoices,true);
  series=(await api.navigate(series.items[0].id)).body;
  assert.notEqual(series.audioChoices,true);
  series=(await api.navigate(series.items[0].id)).body;
  assert.equal(series.audioChoices,true);
  const mixed=(await api.navigate(result.items[2].id)).body;
  assert.notEqual(mixed.audioChoices,true);
  assert.equal(api.media.length,0);
});
