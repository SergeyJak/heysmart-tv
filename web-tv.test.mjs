import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chmod,mkdtemp,readFile,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createScroll} from './web-scroll.mjs';
import {createServer} from './server.mjs';

test('single press moves one row; held navigation accelerates smoothly, release stops it',()=>{
  const s=createScroll(300,8);
  s.down(1,0); s.up(1);
  for(let t=16;t<=240;t+=16)s.frame(t);
  assert.equal(s.frame(250).selected,1);
  s.down(1,300);
  let prev=s.frame(300), early, late;
  for(let t=316;t<=2300;t+=16){
    const cur=s.frame(t);
    assert.ok(cur.position>=prev.position);
    assert.ok(cur.position-prev.position<1);
    if(t===812)early=cur.position;
    if(t===1308)late=cur.position;
    prev=cur;
  }
  assert.ok(early>2 && late>early);
  assert.ok(prev.selected>20);
  const selected=prev.selected;
  s.up(1);
  for(let t=2316;t<2800;t+=16)s.frame(t);
  assert.equal(s.frame(2800).selected,selected);
  assert.ok(Math.abs(s.frame(2816).position-selected)<0.01);
});

test('repeated keydown does not reset ramp; reversal and list bounds',()=>{
  const s=createScroll(25,8);
  s.down(1,0);
  for(let t=16;t<=3000;t+=16){s.down(1,t);s.frame(t);}
  assert.equal(s.frame(3010).selected,24);
  assert.equal(s.frame(3020).offset,17);
  s.down(-1,3100);
  for(let t=3116;t<=6100;t+=16)s.frame(t);
  assert.equal(s.frame(6110).selected,0);
  assert.equal(s.frame(6120).offset,0);
  s.up(-1);s.jump(12);
  assert.equal(s.frame(6200).selected,12);
});

test('standalone catalog and playback require session and never publish other profiles',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'web-tv-'));
  const profiles=join(dir,'profiles.json'), a=join(dir,'a.m3u'), b=join(dir,'b.m3u');
  await writeFile(a,'#EXTINF:-1 group-title="Kino" tvg-chno="10",Alpha\nhttps://example.test/a.m3u8\n#EXTINF:-1 group-title="Kino",Beta\nhttps://example.test/b.m3u8');
  await writeFile(b,'#EXTINF:-1,Other\nhttps://example.test/private.m3u8');
  await writeFile(profiles,JSON.stringify([{name:'A',code:'111111111111',playlist:a},{name:'B',code:'222222222222',playlist:b}]));
  const server=createServer({PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const request=(p,options)=>fetch(base+p,options);
  const shell=await request('/msx/web-tv');
  assert.equal(shell.status,200);
  assert.match(shell.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const html=await shell.text();
  assert.match(html,/MIDNIGHT · LIVE TV/);
  assert.match(html,/<title>HeySmart TV<\/title>/);
  assert.match(html,/<main id="login" hidden>/);
  assert.match(html,/<main id="loading" role="status">/);
  assert.match(html,/<button id="loading-retry" hidden>/);
  assert.equal((await request('/msx/web-tv/client.js')).status,200);
  assert.equal((await request('/msx/web-tv/catalog')).status,401);
  const login=async code=>({Cookie:(await request('/msx/access',{method:'POST',body:JSON.stringify({code})})).headers.get('set-cookie').split(';')[0]});
  const headers=await login('111111111111'), other=await login('222222222222');
  const catalog=async()=>await(await request('/msx/web-tv/catalog',{headers})).json();
  const data=await catalog();
  assert.equal(data.groups.length,2);
  assert.equal(data.groups[0].id,'favorites');
  assert.equal(data.groups[0].name,'Избранное');
  assert.deepEqual(data.groups[0].channels,[]);
  assert.equal(data.groups[0].art,'/msx/art/category-7.svg?v=2');
  assert.deepEqual(data.groups[1].channels.map(c=>c.name),['Alpha','Beta']);
  assert.equal(data.groups[1].channels[0].number,10);
  assert.doesNotMatch(JSON.stringify(data),/m3u8|Other/);
  const path='/msx/web-tv/play/'+data.groups[1].channels[1].id;
  assert.equal((await request(path,{method:'POST'})).status,401);
  assert.equal((await request(path,{method:'POST',headers:other})).status,404);
  assert.equal((await request(path,{method:'POST',headers:{...headers,Origin:'https://msx.benzac.de'}})).status,403);
  assert.equal((await request(path,{headers})).status,405);
  assert.equal((await(await request(path,{method:'POST',headers})).json()).url,'https://example.test/b.m3u8');
  assert.equal((await catalog()).groups[1].channels[0].name,'Beta');
  assert.deepEqual((await catalog()).recent,[data.groups[1].channels[1].id]);
  assert.deepEqual((await (await request('/msx/web-tv/catalog',{headers:other})).json()).recent,[]);
  const id=data.groups[1].channels[1].id;
  const favorite='/msx/web-tv/favorite/'+id, info='/msx/web-tv/info/'+id;
  assert.equal((await request(info)).status,401);
  assert.equal((await request(info,{headers:other})).status,404);
  assert.equal((await request(favorite,{method:'POST'})).status,401);
  assert.equal((await request(favorite,{method:'POST',headers:other})).status,404);
  assert.equal((await request(favorite,{method:'POST',headers:{...headers,Origin:'https://msx.benzac.de'}})).status,403);
  assert.equal((await request(favorite,{headers})).status,405);
  assert.deepEqual(await(await request(favorite,{method:'POST',headers})).json(),{favorite:true});
  assert.equal((await(await request(info,{headers})).json()).favorite,true);
  assert.equal((await catalog()).groups[0].channels[0].id,id);
  const native=await(await request('/msx/tv.json',{headers})).json();
  assert.equal(native.headline,'Телевидение · A');
  assert.equal(native.items.find(item=>item.id==='favorites').data.items[0].headline.includes('Beta'),true);
  assert.deepEqual(await(await request(favorite,{method:'POST',headers})).json(),{favorite:false});
  assert.deepEqual((await catalog()).groups[0].channels,[]);
  assert.ok(!native.items.some(item=>item.id==='web-tv-lab'));
  assert.ok(native.items.some(item=>item.id.startsWith('group-')));
  assert.doesNotMatch(JSON.stringify(native.items),/web-tv/);
});

async function privateTv(t) {
  const dir=await mkdtemp(join(tmpdir(),'web-tv-'));
  const profiles=join(dir,'profiles.json'), playlist=join(dir,'playlist.m3u');
  await writeFile(playlist,'#EXTINF:-1 group-title="Kino",Alpha\nhttps://example.test/a.m3u8');
  await writeFile(profiles,JSON.stringify([{name:'A',code:'111111111111',playlist}]));
  const server=createServer({PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const request=(path,options)=>fetch(base+path,options);
  const login=headers=>request('/msx/access',{method:'POST',headers,body:JSON.stringify({code:'111111111111'})});
  return {login,request,preferences:profiles+'.preferences'};
}

test('LG webOS Chromium 53 can accept its login and logout cookies',async t=>{
  const {login,request}=await privateTv(t);
  for(const [version,sameSite] of [[38,true],[53,false],[66,false],[67,true],[120,true]]) {
    const agent={'User-Agent':'Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/'+version+'.0.0.0 Safari/537.36'};
    const response=await login(agent);
    const cookie=response.headers.get('set-cookie');
    assert.equal((await response.json()).response.status,200);
    assert.match(cookie,/Path=\/msx\/; Max-Age=\d+; HttpOnly; Secure/);
    assert.equal(cookie.includes('SameSite=None'),sameSite,`Chromium ${version}`);
    const headers={...agent,Cookie:cookie.split(';')[0]};
    assert.equal((await request('/msx/web-tv/catalog',{headers})).status,200);
    const logout=await request('/msx/logout',{method:'POST',headers});
    const cleared=logout.headers.get('set-cookie');
    assert.match(cleared,/Max-Age=0; HttpOnly; Secure/);
    assert.equal(cleared.includes('SameSite=None'),sameSite);
    assert.equal((await request('/msx/web-tv/catalog',{headers})).status,401);
  }
});

test('unreadable preferences do not block login, catalog or authorized playback',async t=>{
  const {login,request,preferences}=await privateTv(t);
  const headers={Cookie:(await login()).headers.get('set-cookie').split(';')[0]};
  const catalog=await(await request('/msx/web-tv/catalog',{headers})).json();
  const id=catalog.groups[1].channels[0].id;
  const play='/msx/web-tv/play/'+id;
  assert.equal((await request(play,{method:'POST',headers})).status,200);
  const [file]=await readdir(preferences);
  const state=join(preferences,file);
  await writeFile(state,'incomplete JSON');

  const response=await login();
  assert.equal((await response.json()).response?.status,200);
  const session={Cookie:response.headers.get('set-cookie').split(';')[0]};
  const web=await request('/msx/web-tv/catalog',{headers:session});
  assert.equal(web.status,200);
  assert.deepEqual((await web.json()).recent,[]);
  const native=await request('/msx/tv.json',{headers:session});
  assert.equal(native.status,200);
  assert.equal((await native.json()).headline,'Телевидение · A');
  const playback=await request(play,{method:'POST',headers:session});
  assert.equal(playback.status,200);
  assert.deepEqual(await playback.json(),{url:'https://example.test/a.m3u8'});
  for(const path of ['/msx/remember/'+id,'/msx/search/ui/pick/'+id]) {
    const result=await request(path,{method:'POST',headers:session});
    assert.equal(result.status,200);
    assert.equal((await result.json()).response.data.action,'video:https://example.test/a.m3u8');
  }
  const watched=await request('/msx/watched/'+id,{method:'POST',headers:session});
  assert.equal(watched.status,200);
  assert.equal((await watched.json()).response.data.action,'quiet');
  assert.equal((await request('/msx/web-tv/favorite/'+id,{method:'POST',headers:session})).status,503);
  assert.equal(await readFile(state,'utf8'),'incomplete JSON');
  const malformed=JSON.stringify({favorites:{[id]:true},recent:[id]});
  await writeFile(state,malformed);
  assert.equal((await request(play,{method:'POST',headers:session})).status,200);
  assert.equal(await readFile(state,'utf8'),malformed);
});

test('authorized playback survives a read-only preferences directory',{
  skip:process.platform==='win32'||process.getuid?.()===0
},async t=>{
  const {login,request,preferences}=await privateTv(t);
  const headers={Cookie:(await login()).headers.get('set-cookie').split(';')[0]};
  const catalog=await(await request('/msx/web-tv/catalog',{headers})).json();
  const id=catalog.groups[1].channels[0].id;
  const favorite='/msx/web-tv/favorite/'+id;
  assert.equal((await request(favorite,{method:'POST',headers})).status,200);
  const [file]=await readdir(preferences);
  const state=join(preferences,file);
  const initial=await readFile(state,'utf8');
  await chmod(preferences,0o500);
  try {
    const playback=await request('/msx/web-tv/play/'+id,{method:'POST',headers});
    assert.equal(playback.status,200);
    assert.deepEqual(await playback.json(),{url:'https://example.test/a.m3u8'});
    assert.equal((await request(favorite,{method:'POST',headers})).status,503);
    assert.equal(await readFile(state,'utf8'),initial);
    assert.deepEqual(await readdir(preferences),[file]);
  } finally { await chmod(preferences,0o700); }
});

test('legacy TV geometry uses explicit dimensions without modern inset or grid sizing',async()=>{
  const {webTvCss}=await import('./web-tv.mjs');
  assert.doesNotMatch(webTvCss,/(?:^|[;{])inset:|grid-template-columns:|display:grid|(?:^|[;{])gap:/);
  assert.match(webTvCss,/#rows\{[^}]*width:100%;height:100%/);
  assert.match(webTvCss,/\.channel\{[^}]*width:100%/);
  assert.match(webTvCss,/#list\{[^}]*width:46%;height:100%/);
  assert.match(webTvCss,/#player\{[^}]*width:100%;height:100%/);
});

test('TV Lab reuses Midnight design tokens and local artwork',async()=>{
  const {webTvCss,webTvHtml}=await import('./web-tv.mjs');
  const {midnight}=await import('./theme.mjs');
  for(const color of [midnight.background,midnight.surface,midnight.panel,midnight.accent,midnight.accentSurface]) assert.ok(webTvCss.includes(color));
  assert.match(webTvCss,/midnight\.png/);
  assert.match(webTvCss,/live-shade\.png/);
  assert.match(webTvHtml,/id="playerbar" hidden/);
});

test('web search matches partial names, multiple words, Russian ё and removes favorite duplicates',async()=>{
  const {searchWebChannels}=await import('./web-tv.mjs');
  const a={id:'a',name:'Ёлка HD'}, b={id:'b',name:'Cinema World HD'}, c={id:'c',name:'Cinema Kids'};
  const groups=[{id:'favorites',channels:[a]},{channels:[a,b,c]}];
  assert.deepEqual(searchWebChannels(groups,'елка hd'),[a]);
  assert.deepEqual(searchWebChannels(groups,'WORLD cinema'),[b]);
  assert.deepEqual(searchWebChannels(groups,'cinema'),[b,c]);
  assert.deepEqual(searchWebChannels(groups,' '),[]);
  assert.deepEqual(searchWebChannels(groups,'nonexistent'),[]);
});

test('keyboard vertical navigation follows the nearest visual column in centered rows',async()=>{
  const {keyboardColumn,webTvHtml}=await import('./web-tv.mjs');
  const rows=['ЙЦУКЕНГШЩЗХЪ','ФЫВАПРОЛДЖЭ','ЯЧСМИТЬБЮЁ','12345'].map(r=>Array.from(r));
  assert.equal(keyboardColumn(rows,0,0,1),0);
  assert.equal(keyboardColumn(rows,0,11,1),10);
  assert.equal(keyboardColumn(rows,2,9,3),4);
  assert.equal(keyboardColumn(rows,3,0,2),0);
  for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
    assert.equal(keyboardColumn(rows,r,c,r),c);
    for(let target=0;target<rows.length;target++){
      const col=keyboardColumn(rows,r,c,target);
      assert.ok(col>=0&&col<rows[target].length);
    }
  }
  assert.match(webTvHtml,/id="search-open"[^>]*aria-label="Поиск каналов"><svg/);
});

test('channel sort modes are independent, preserve IDs/numbers and do not mutate the catalog',async()=>{
  const {sortWebChannels}=await import('./web-tv.mjs');
  const a={id:'a',number:51,name:'Киномикс'}, b={id:'b',number:37,name:'Альфа'}, c={id:'c',number:1,name:'Бета'}, d={id:'d',number:2,name:'Гамма'};
  const list=[c,d,b,a];
  const ids=entries=>entries.map(x=>x.id);
  assert.deepEqual(ids(sortWebChannels(list,'recent',['a','b'])),['a','b','c','d']);
  assert.deepEqual(ids(sortWebChannels(list,'recent',['d','a','b'])),['d','a','b','c']);
  assert.deepEqual(ids(sortWebChannels(list,'alpha',['a','b'])),['b','c','d','a']);
  assert.deepEqual(ids(sortWebChannels(list,'number',['a','b'])),['c','d','b','a']);
  assert.deepEqual(ids(list),['c','d','b','a']);
  assert.deepEqual(list.map(x=>x.number),[1,2,37,51]);
  assert.deepEqual(ids(sortWebChannels([{id:'x',number:1},{id:'y',number:1},{id:'z'}],'number',[])),['x','y','z']);
});

test('web EPG snapshot supplies timestamps and future synopses for local programme transitions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'web-epg-'));
  const playlist=join(dir,'a.m3u'), index=join(dir,'epg.json'), profiles=join(dir,'profiles.json');
  const now=Date.now();
  await writeFile(playlist,'#EXTINF:-1 tvg-id="cinema" group-title="Kino",Film\nhttps://example.test/film.m3u8');
  await writeFile(index,JSON.stringify({cinema:[
    {title:'Old',start:now-60000,stop:now+60000,description:'Old synopsis'},
    {title:'New',start:now+60000,stop:now+180000},
    {title:'New',start:now+60000,stop:now+180000,description:'New synopsis'},
    {title:'Later',start:now+180000,stop:now+240000,description:'Later synopsis'}]}));
  await writeFile(profiles,JSON.stringify([{name:'A',code:'111111111111',playlist,epgIndex:index}]));
  const server=createServer({PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const login=await fetch(base+'/msx/access',{method:'POST',body:JSON.stringify({code:'111111111111'})});
  const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
  const data=await(await fetch(base+'/msx/web-tv/catalog',{headers})).json();
  const c=data.groups[1].channels[0];
  assert.equal(c.programme.start,now-60000);
  assert.equal(c.programme.stop,now+60000);
  assert.deepEqual(c.next.map(p=>[p.title,p.start,p.stop,p.description]),[
    ['New',now+60000,now+180000,'New synopsis'],['Later',now+180000,now+240000,'Later synopsis']]);
  const info=await(await fetch(base+'/msx/web-tv/info/'+c.id,{headers})).json();
  assert.deepEqual(info.next,c.next);
  assert.equal(info.guideAvailable,true);
  await writeFile(index,'{unfinished');
  const failed=await(await fetch(base+'/msx/web-tv/info/'+c.id,{headers})).json();
  assert.equal(failed.guideAvailable,false);
  const failedCatalog=await(await fetch(base+'/msx/web-tv/catalog',{headers})).json();
  assert.equal(failedCatalog.guideAvailable,false);
  await writeFile(index,'{}');
  const empty=await(await fetch(base+'/msx/web-tv/info/'+c.id,{headers})).json();
  assert.equal(empty.guideAvailable,true);
  assert.equal(empty.programme,null);
});
