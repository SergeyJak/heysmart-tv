import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createFilmCatalogSession,descriptionText,posterUrl,posterDescriptors} from './catalog-session.mjs';
import {createPlayerLab} from './lab.mjs';
import {mediaHttpsUrl,prepareMediaUrl} from './media-transport.mjs';

function fixture(){
  const calls=[];
  const root={channels:[]};
  const films={channels:[{title:'Genre',playlist_url:'/fork/genre'},{title:'Film',logo_30x30:'https://img.example/cover',playlist_url:'/fork/secret',description:'<style>.item-desc { padding:0; }</style><div>A film &amp; story</div>'}]};
  const voices={channels:[{title:'..',playlist_url:'/fork/back'},{title:'Voice',playlist_url:'/fork/voice'}]};
  const options={channels:[{title:'..',playlist_url:'/fork/back'},{title:'720p',stream_url:'http://media.example/private.mp4'},{title:'480p',stream_url:'http://media.example/480.mp4'}]};
  const probe={home:async()=>{calls.push('home');return root;},category:async()=>{calls.push('films');return films;},filmDetails:async()=>{calls.push('details');return voices;},playbackOptions:async()=>{calls.push('options');return options;}};
  return {probe,calls};
}
test('catalog navigates opaque pages and checks exactly one chosen quality; never exposes portal links',async()=>{
  const {probe,calls}=fixture();
  const catalog=createFilmCatalogSession(probe,'session',{prepareMedia:async(doc,title)=>{calls.push(title);return mediaHttpsUrl(doc,title);}});
  const films=await catalog.home();
  assert.equal(films.items.length,1);assert.equal(films.items[0].title,'Film');assert.equal(films.items[0].description,'A film & story');
  assert.deepEqual(calls,['home','films']);
  const voices=await catalog.navigate(films.items[0].id);
  assert.equal(voices.items.length,1);assert.equal(voices.items[0].title,'Voice');
  assert.equal(await catalog.navigate(films.items[0].id),voices);
  const options=await catalog.navigate(voices.items[0].id);
  assert.equal(options.items.length,2);
  assert.doesNotMatch(JSON.stringify([films,voices,options]),/\/fork\/|private\.mp4/);
  const play=await catalog.play(options.items[0].id);
  assert.deepEqual(play.sources,[{label:'720p',url:'https://media.example/private.mp4'}]);
  assert.deepEqual(calls,['home','films','details','options','720p']);
  await assert.rejects(catalog.play(films.items[0].id),/Видео не найдено/);
  await assert.rejects(catalog.navigate('https://example.com'),/Раздел не найден/);
});
test('rate limit blocks further provider requests until Retry-After expires',async()=>{
  const {probe}=fixture();let t=1000,checks=0;
  const catalog=createFilmCatalogSession(probe,'session',{now:()=>t,prepareMedia:async(doc,title)=>{checks++;if(checks===1)throw Object.assign(Error('limited'),{status:429,retryAfter:30});return mediaHttpsUrl(doc,title);}});
  const films=await catalog.home(), voices=await catalog.navigate(films.items[0].id), options=await catalog.navigate(voices.items[0].id);
  await assert.rejects(catalog.play(options.items[0].id),e=>e.status===429&&e.retryAfter===30);
  await assert.rejects(catalog.play(options.items[1].id),e=>e.status===429);
  assert.equal(checks,1);t+=30000;
  assert.equal((await catalog.play(options.items[1].id)).sources[0].label,'480p');
});
test('private catalog HTTP routes require capability and never accept raw URLs',async t=>{
  const {probe}=fixture(),catalog=createFilmCatalogSession(probe,'session');
  const key='b'.repeat(64),server=createPlayerLab({preview:{key,catalog}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,headers={cookie:'cinema_preview='+key};
  assert.equal((await fetch(base+'/catalog.json')).status,403);
  const data=await (await fetch(base+'/catalog.json',{headers})).json();
  assert.equal(data.provider,'filmix-catalog');assert.equal(data.page.items.length,1);
  const next=await fetch(base+'/catalog/page/'+data.page.items[0].id,{headers});
  assert.equal(next.status,200);assert.equal((await next.json()).kind,'voices');
  assert.equal((await fetch(base+'/catalog/play/https://example.com',{headers})).status,404);
  assert.equal((await fetch(base+'/catalog/page/'+'a'.repeat(32),{headers})).status,404);
});

test('film descriptions remove provider CSS, scripts and markup before truncation',()=>{
  const html='<style>'+'.item-desc{padding:0}'.repeat(40)+'</style><div><img src="https://img.example/cover">Год: 2026<br>Фильм &laquo;Название&raquo; &amp; &#1040;</div><script>alert(1)</script>';
  assert.equal(descriptionText(html),'Год: 2026 Фильм «Название» & А');
  assert.equal(descriptionText('<p>Описание</p><style>unfinished'),'Описание');
  assert.equal(descriptionText('  A&nbsp; B  '),'A B');
  assert.equal(descriptionText('<p>abcdef</p>',3),'abc');
});

test('binding API is explicit, authenticated, same-origin and cannot run via GET',async t=>{
  const {probe}=fixture();const catalog=createFilmCatalogSession(probe,'session');let calls=0;
  const binding={begin:async()=>{calls++;return {state:'challenge',code:'AB12'};}};
  const key='c'.repeat(64),server=createPlayerLab({preview:{key,catalog,binding}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port,headers={cookie:'cinema_preview='+key,origin:base,'x-cinema-action':'bind'};
  assert.equal((await fetch(base+'/binding/begin',{headers})).status,405);
  assert.equal((await fetch(base+'/binding/begin',{method:'POST',headers:{origin:base,'x-cinema-action':'bind'}})).status,403);
  assert.equal((await fetch(base+'/binding/begin',{method:'POST',headers:{...headers,origin:'https://other.example'}})).status,403);
  assert.equal((await fetch(base+'/binding/begin',{method:'POST',headers:{cookie:headers.cookie,origin:base}})).status,403);
  assert.equal(calls,0);
  const response=await fetch(base+'/binding/begin',{method:'POST',headers});assert.equal(response.status,200);assert.equal((await response.json()).code,'AB12');assert.equal(calls,1);
});
test('session replacement does not reset provider cooldown',async()=>{
  const {probe}=fixture();let t=1000;
  const catalog=createFilmCatalogSession(probe,'session',{now:()=>t});
  await assert.rejects(catalog.runExclusive(async()=>{throw Object.assign(Error('limited'),{status:429,retryAfter:30});}),e=>e.status===429);
  catalog.replaceSession('updated');
  await assert.rejects(catalog.home(),e=>e.status===429);
  t+=30000;assert.equal((await catalog.home()).kind,'films');
});

test('poster descriptors allow only plain HTTPS image URLs and reject credentials, local names and signed queries',()=>{
  assert.equal(posterUrl('https://img.example.com/cover.jpg'),'https://img.example.com/cover.jpg');
  for(const u of ['http://img.example.com/a.jpg','https://img.example.com/a.jpg?token=secret','https://localhost/a.jpg','https://127.0.0.1/a.jpg','https://user:pass@img.example.com/a.jpg','https://img.example.com/a.svg','https://img.example.com/a.jpg#x'])assert.equal(posterUrl(u),'');
});
test('categories browse nested provider pages on demand, without triggering media requests',async()=>{
  const root={channels:[{title:'Сериалы',playlist_url:'/fork/series'},{title:'Мой профиль',playlist_url:'/fork/profile'},{title:'Поиск',playlist_url:'/fork/search',search_on:'1'}]};
  const docs={
    'Сериалы':{channels:[{title:'Сериал',logo_30x30:'https://img.example.com/cover.jpg',playlist_url:'/fork/show'}]},
    'Сериал':{channels:[{title:'Сезон 1',playlist_url:'/fork/season'}]},
    'Сезон 1':{channels:[{title:'Серия 1',playlist_url:'/fork/episode'}]},
    'Серия 1':{channels:[{title:'720p',stream_url:'http://media.example/episode.mp4'}]}
  };
  const calls=[];
  const catalog=createFilmCatalogSession({home:async()=>{calls.push('home');return root;},category:async(_doc,title)=>{calls.push(title);return docs[title];}},'session',{prepareMedia:async()=>{throw Error('must not fetch media');}});
  let page=await catalog.categories();assert.equal(page.items.length,1);
  assert.equal(page.items[0].title,'Сериалы');assert.deepEqual(calls,['home']);
  page=await catalog.navigate(page.items[0].id);assert.equal(page.items[0].poster,'https://img.example.com/cover.jpg');
  for(let i=0;i<3;i++)page=await catalog.navigate(page.items[0].id);
  assert.equal(page.kind,'quality');assert.equal(page.items[0].action,'play');
  assert.deepEqual(calls,['home','Сериалы','Сериал','Сезон 1','Серия 1']);
});

test('provider cooldown is persisted and respected by a restarted catalog session',async()=>{
  const {probe,calls}=fixture();let t=1000,saved=0;
  const first=createFilmCatalogSession(probe,'session',{now:()=>t,persistCooldown:async deadline=>{saved=deadline;}});
  await assert.rejects(first.runExclusive(async()=>{throw Object.assign(Error('limited'),{status:429,retryAfter:36000});}),e=>e.status===429);
  assert.equal(saved,36001000);
  const restarted=createFilmCatalogSession(probe,'session',{now:()=>t,initialBlockedUntil:saved});
  await assert.rejects(restarted.home(),e=>e.status===429&&e.retryAfter===36000);
  assert.deepEqual(calls,[]);
  restarted.replaceSession('updated');
  await assert.rejects(restarted.runExclusive(async()=>{throw Error('must not fetch');}),e=>e.status===429);
  t=saved;assert.equal((await restarted.home()).kind,'films');
});

test('home and Categories → Films share an upstream section without conflating their page views',async()=>{
  let reads=0;
  const root={channels:[{title:'Фильмы',playlist_url:'/fork/films'}]};
  const films={channels:[{title:'Film',logo_30x30:'cover',playlist_url:'/fork/film'}]};
  const catalog=createFilmCatalogSession({
    home:async()=>root,
    category:async()=>{reads++;return films;}
  },'fixture');
  assert.equal((await catalog.home()).kind,'films');
  const menu=await catalog.categories();
  assert.equal((await catalog.navigate(menu.items[0].id)).kind,'browse');
  assert.equal(reads,1);
});

test('Films cache also works from categories first and is cleared by new session',async()=>{
  let reads=0;
  const root={channels:[{title:'Фильмы',playlist_url:'/fork/films'}]};
  const films={channels:[{title:'Film',logo_30x30:'cover',playlist_url:'/fork/film'}]};
  const catalog=createFilmCatalogSession({home:async()=>root,category:async()=>{reads++;return films;}},'fixture');
  const menu=await catalog.categories();
  await catalog.navigate(menu.items[0].id);
  await catalog.home();
  assert.equal(reads,1);
  catalog.replaceSession('updated');
  await catalog.home();
  assert.equal(reads,2);
});

test('normal catalog playback prepares exactly one selected source with DNS only and never calls HEAD',async()=>{
  const {probe}=fixture();const resolutions=[];
  const catalog=createFilmCatalogSession(probe,'session',{
    prepareMedia:(doc,title)=>prepareMediaUrl(doc,title,async(host,opts)=>{
      resolutions.push([host,opts]);return [{address:'8.8.8.8',family:4}];
    })
  });
  const films=await catalog.home(), voices=await catalog.navigate(films.items[0].id), options=await catalog.navigate(voices.items[0].id);
  assert.deepEqual(resolutions,[]);
  assert.deepEqual((await catalog.play(options.items[0].id)).sources,[{label:'720p',url:'https://media.example/private.mp4'}]);
  assert.deepEqual(resolutions,[['media.example',{all:true,family:4}]]);
});
test('DNS-only preparation rejects nonpublic and unresolved hosts',async()=>{
  const doc={channels:[{title:'720p',stream_url:'https://media.example/test.mp4'}]};
  for(const addresses of [[],[{address:'127.0.0.1'}],[{address:'8.8.8.8'},{address:'10.0.0.1'}]]){
    await assert.rejects(prepareMediaUrl(doc,'720p',async()=>addresses),/Public IPv4 required/);
  }
  await assert.rejects(prepareMediaUrl({channels:[{title:'720p',stream_url:'https://127.0.0.1/test.mp4'}]},'720p',async()=>assert.fail('must not resolve unsafe descriptor')),/Unsupported media descriptor/);
});

test('explicit search reuses root and cached results, preserves poster safety and never prepares video',async()=>{
  let homes=0,searches=0;
  const catalog=createFilmCatalogSession({
    home:async()=>{homes++;return {channels:[]};},
    search:async(_root,term)=>{searches++;assert.equal(term,'Леон');return {channels:[{
      title:'Леон',playlist_url:'/fork/film',poster:'https://img.example.com/full.jpg',logo_30x30:'https://img.example.com/small.jpg'
    }]};}
  },'fixture',{prepareMedia:async()=>assert.fail('search must not load video')});
  await assert.rejects(catalog.search(' '),{status:400});
  const result=await catalog.search(' Леон ');
  assert.equal(result.items[0].poster,'https://img.example.com/full.jpg');
  assert.equal(await catalog.search('Леон'),result);
  assert.equal(homes,1);assert.equal(searches,1);
  catalog.replaceSession('updated');
  await catalog.search('Леон');assert.equal(homes,2);assert.equal(searches,2);
});
test('direct quality list on film detail is playable without a redundant voice request',async()=>{
  const {probe}=fixture();
  probe.filmDetails=async()=>({channels:[{title:'720p',stream_url:'https://media.example/film.mp4'}]});
  const catalog=createFilmCatalogSession(probe,'fixture',{prepareMedia:async(doc,title)=>mediaHttpsUrl(doc,title)});
  const films=await catalog.home(),quality=await catalog.navigate(films.items[0].id);
  assert.equal(quality.kind,'quality');
  assert.equal((await catalog.play(quality.items[0].id)).title,'Film');
});

test('posters prefer provider-supplied full images and retain a safe thumbnail fallback',()=>{
  const thumb='https://img.example.com/small.jpg',full='https://img.example.com/full.jpg';
  assert.deepEqual(posterDescriptors({logo_30x30:thumb,poster:full}),{poster:full,posterFallback:thumb});
  assert.deepEqual(posterDescriptors({logo_30x30:thumb,description:'<img src="'+full+'">'}),{poster:full,posterFallback:thumb});
  assert.deepEqual(posterDescriptors({logo_30x30:thumb,description:"<img src='"+thumb+"' data-src='"+full+"'>"}),{poster:full,posterFallback:thumb});
  for(const description of ['<img src="https://other.example.com/full.jpg">','<img src="https://img.example.com/full.jpg?token=secret">','<script><img src="'+full+'"></script>','<!--<img src="'+full+'">-->','<img x-src="'+full+'">']){
    assert.deepEqual(posterDescriptors({logo_30x30:thumb,description}),{poster:thumb});
  }
  assert.deepEqual(posterDescriptors({logo_30x30:'https://localhost/a.jpg',description:'<img src="'+full+'">'}),{});
});
test('search returns the submitted term as page metadata including cached results',async()=>{
  const catalog=createFilmCatalogSession({home:async()=>({channels:[]}),search:async()=>({channels:[]})},'fixture');
  const first=await catalog.search(' Леон ');
  assert.equal(first.searchQuery,'Леон');
  assert.equal((await catalog.search('Леон')).searchQuery,'Леон');
});
