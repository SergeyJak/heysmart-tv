import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { home, parseM3u, channelPage, createServer, parseFilmixAction, currentProgram, channelId, guidePreview, findChannels } from './server.mjs';

test('native launcher uses two selectable service cards', () => {
  const tiles = home('https://example.test', 'menu:https://film.example.test/').pages[0].items;
  assert.equal(tiles.find(x => x.id === 'tv').action, 'content:user:https://example.test/msx/tv.json');
  assert.equal(tiles.find(x => x.id === 'filmix').action, 'menu:https://film.example.test/');
  assert.equal(tiles.filter(x => x.focus).length, 1);
  assert.equal(tiles.filter(x => x.action).length, 2);
  assert.equal(tiles.find(x => x.id === 'tv').image, 'https://example.test/msx/art/tv.svg?v=3');
  assert.match(tiles.find(x => x.id === 'filmix').color, /^#[0-9A-F]{6}$/);
});
test('parse M3U attributes, commas and skip unsafe protocols', () => {
  const list = parseM3u('#EXTM3U\r\n#EXTINF:-1 group-title="News, local",Channel, HD\r\nhttps://example.test/live.m3u8\r\n#EXTINF:-1,Bad\r\nfile:///tmp/test\r\n');
  assert.deepEqual(list, [{name:'Channel, HD',group:'News, local',url:'https://example.test/live.m3u8'}]);
  assert.equal(channelPage(list).items[0].action, 'video:https://example.test/live.m3u8');
  assert.equal(channelPage([]).items[0].id, 'empty');
});
test('reject private playlist without explicit private-network mode', () => {
  assert.throws(() => createServer({ TV_PLAYLIST_FILE: '/private/list.m3u' }), /Private playlists/);
});
test('HTTP routes and safe unconfigured default', async t => {
  const server = createServer({PUBLIC_BASE_URL:'http://localhost:8080'});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const start = await (await fetch(base + '/msx/start.json')).json();
  assert.equal(start.parameter, 'content:http://localhost:8080/msx/home.json');
  for (const path of ['/msx/start.json', '/msx/home.json', '/msx/tv.json']) {
    assert.equal((await fetch(base + path + '?_=' + Date.now())).status, 200);
  }
  const launcher = await (await fetch(base + '/msx/home.json')).json();
  assert.equal(launcher.headline, 'HeySmart TV');
  const tv = await fetch(base + '/msx/tv.json');
  assert.equal(tv.headers.get('cache-control'), 'no-store');
  assert.equal((await tv.json()).pages[0].items[0].id, 'setup');
  assert.equal((await fetch(base + '/msx/art/tv.svg')).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await fetch(base + '/missing')).status, 404);
  assert.equal((await fetch(base + '/health', {method:'POST'})).status, 405);
});

test('Filmix requires a verified HTTPS MSX action', () => {
  assert.equal(parseFilmixAction('menu:https://film.example.test/menu.json'), 'menu:https://film.example.test/menu.json');
  assert.throws(() => parseFilmixAction('menu:http://film.example.test/menu.json'));
  assert.throws(() => parseFilmixAction('link:https://user:pass@film.example.test/'));
});
test('private access never exposes a catalog before code entry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'heysmart-test-'));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const playlist = join(dir, 'test.m3u'), profiles = join(dir, 'profiles.json');
  await writeFile(playlist, '#EXTM3U\n#EXTINF:-1 group-title="News",Test\nhttps://example.test/secret/live.m3u8\n#EXTINF:-1,External\nhttps://external.test/source.m3u8\n');
  await writeFile(profiles, JSON.stringify([{name:'Family',code:'123456789012',playlist}]));
  assert.throws(() => createServer({TV_PROFILES_FILE:profiles}), /HTTPS/);
  const server = createServer({PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const page = await (await fetch(base+'/msx/tv.json')).text();
  assert.ok(page.includes('execute:code:user:'));
  assert.ok(!page.includes('/secret/'));
  assert.equal((await fetch(base+'/msx/access?code=123456789012')).status,404);
  const submit = async code => (await (await fetch(base+'/msx/access',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:JSON.stringify({code})})).json()).response;
  const denied = await submit('999999999999');
  assert.equal(denied.status,400);
  assert.match(denied.message,/Неверный код/);
  assert.ok(!JSON.stringify(denied).includes('/secret/'));
  const allowed = await submit('123456789012');
  assert.equal(allowed.data.action,'content:data');
  assert.equal(allowed.data.data.items.find(x=>x.id.startsWith('group-')).data.items[0].action,'video:https://example.test/secret/live.m3u8');
  assert.ok(!JSON.stringify(allowed).includes('external.test'));
  for(let i=0;i<10;i++) await submit('999999999999');
  assert.match((await submit('123456789012')).message,/Слишком много/);
});

test('remembered profile survives process restart and logout revokes it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'heysmart-session-'));
  const playlist = join(dir,'test.m3u'), profiles = join(dir,'profiles.json');
  await writeFile(playlist, '#EXTM3U\n#EXTINF:-1 group-title="Кино" tvg-logo="https://images.example.test/logo.png",Cinema\nhttps://example.test/private/live.m3u8\n');
  await writeFile(profiles, JSON.stringify([{name:'Family',code:'123456789012',playlist}]));
  const env = {PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles};
  let server;
  const stop = async () => { if (server?.listening) await new Promise(resolve=>server.close(resolve)); };
  t.after(async()=>{await stop(); await rm(dir,{recursive:true,force:true});});
  const start = async () => {
    server = createServer(env); server.listen(0,'127.0.0.1'); await once(server,'listening');
    return 'http://127.0.0.1:' + server.address().port;
  };
  let base = await start();
  const login = await fetch(base+'/msx/access',{method:'POST',headers:{Origin:'https://msx.benzac.de'},body:JSON.stringify({code:'123456789012'})});
  const header=login.headers.get('set-cookie');
  assert.match(header,/HttpOnly; Secure; SameSite=None/);
  assert.equal(login.headers.get('access-control-allow-credentials'),'true');
  const cookie=header.split(';')[0];
  assert.ok(!cookie.includes('123456789012'));
  const content = (await login.json()).response.data.data;
  assert.equal(content.items.find(x=>x.id.startsWith('group-')).data.items[0].image,'https://images.example.test/logo.png');
  assert.equal(content.items.find(x=>x.id.startsWith('group-')).data.items[0].action,'video:https://example.test/private/live.m3u8');
  const group = content.items.find(x=>x.id.startsWith('group-'));
  const options = group.data.items[0].options.items;
  const favoritePath = new URL(options[0].action.replace('execute:user:','')).pathname;
  const rememberPath = new URL(options[1].action.replace('execute:user:','')).pathname;
  const post = async (path, authenticated) => (await (await fetch(base+path,{method:'POST',headers:authenticated?{Cookie:cookie}:{}})).json()).response;
  assert.equal((await post(favoritePath,false)).status,400);
  assert.equal((await post(favoritePath,true)).status,200);
  assert.equal((await post(rememberPath,true)).data.action,group.data.items[0].action);
  const searchPath = '/msx/search?input=Cinema&offset=0&limit=36';
  assert.equal((await (await fetch(base+searchPath)).json()).items.length,0);
  const found = await (await fetch(base+searchPath,{headers:{Cookie:cookie}})).json();
  assert.equal(found.items.length,1);
  assert.equal(found.items[0].action,group.data.items[0].action);
  assert.ok(content.items.find(x=>x.id==='search').action.includes('&credentials'));
  await stop(); base=await start();
  const get=async value=>(await fetch(base+'/msx/tv.json',{headers:value?{Cookie:value}:{}})).text();
  assert.ok((await get(cookie)).includes('/private/live.m3u8'));
  const saved = JSON.parse(await get(cookie)).items;
  assert.equal(saved.find(x=>x.id==='favorites').data.items[0].action,group.data.items[0].action);
  assert.equal(saved.find(x=>x.id==='recent').data.items[0].action,group.data.items[0].action);
  assert.equal((await post(favoritePath,true)).status,200);
  assert.equal(JSON.parse(await get(cookie)).items.find(x=>x.id==='favorites').data.items[0].id,'empty');
  assert.ok(!(await get()).includes('/private/live.m3u8'));
  assert.ok(!(await get('__Secure-heysmart_tv='+'a'.repeat(64))).includes('/private/live.m3u8'));
  assert.equal((await fetch(base+'/msx/logout',{method:'POST',headers:{Cookie:cookie,Origin:'https://evil.example'}})).status,403);
  assert.ok((await get(cookie)).includes('/private/live.m3u8'));
  const logout=await fetch(base+'/msx/logout',{method:'POST',headers:{Cookie:cookie,Origin:'https://msx.benzac.de'}});
  assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
  assert.ok(!(await get(cookie)).includes('/private/live.m3u8'));
  const second=await fetch(base+'/msx/access',{method:'POST',body:JSON.stringify({code:'123456789012'})});
  const secondCookie=second.headers.get('set-cookie').split(';')[0];
  await writeFile(profiles,JSON.stringify([{name:'Family',code:'999999999999',playlist}]));
  assert.ok(!(await get(secondCookie)).includes('/private/live.m3u8'));
});

test('guide matches channel ids and programme boundaries', () => {
  const now=10000;
  const programme={title:'News',start:9000,stop:11000};
  assert.deepEqual(currentProgram({abc:[programme]},'abc',now),programme);
  assert.equal(currentProgram({abc:[programme]},'abc',11000),null);
  assert.equal(currentProgram({abc:[programme]},'other',now),null);
  const channel=parseM3u('#EXTM3U\n#EXTINF:-1 tvg-id="abc",Test\nhttps://example.test/a.m3u8\n')[0];
  assert.equal(channel.tvgId,'abc');
  assert.match(channelId(channel),/^[a-f0-9]{32}$/);
});

test('single column, focused guide, progress and name search', () => {
  const now=Date.now();
  const channel={name:'Кино HD',group:'Кино',tvgId:'abc',url:'https://example.test/one.m3u8'};
  const second={name:'Первый канал',group:'Общие',url:'https://example.test/two.m3u8'};
  const guide={abc:[{title:'Фильм сейчас',start:now-60000,stop:now+60000},{title:'Следующий фильм',start:now+60000,stop:now+120000}]};
  const page=channelPage([channel,second],'Кино','https://example.test',{guide,state:{favorites:[],recent:[]}});
  assert.equal(page.template.area,'0,0,6,6');
  assert.equal(page.overlay.items[0].layout,'6,0,6,6');
  assert.match(page.items[0].text,/Фильм сейчас/);
  assert.ok(page.items[0].progress>0 && page.items[0].progress<1);
  assert.equal(page.items[0].live.type,'schedule');
  assert.equal(page.items[0].selection.action,'update:content:overlay:guide');
  assert.match(page.items[0].selection.data.text,/Следующий фильм/);
  assert.equal(page.items[1].progress,-1);
  assert.equal(page.items[0].action,'video:'+channel.url);
  assert.deepEqual(findChannels([channel,second],'КИНО hd'),[channel]);
  assert.deepEqual(findChannels([second],'первый'),[second]);
  assert.deepEqual(findChannels([second],'   '),[]);
  assert.equal(guidePreview(channel,guide,now).headline,channel.name);
});
