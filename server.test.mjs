import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { home, parseM3u, channelPage, createServer, parseFilmixAction, currentProgram, channelId, guidePreview, findChannels, nativeSearchPage, newSearchState, applySearchKey, withPlaybackDevice } from './server.mjs';

test('launcher has two tiles and retains the explicit native fallback', () => {
  const tiles = home('https://example.test', 'menu:https://film.example.test/').pages[0].items;
  assert.equal(tiles.find(x => x.id === 'tv').action, 'link:https://example.test/msx/web-tv?from=msx');
  const fallback=home('https://example.test','menu:https://film.example.test/',true).pages[0].items;
  assert.deepEqual(fallback.map(x=>x.id),['tv','filmix']);
  assert.equal(fallback.find(x=>x.id==='tv').action,'content:user:https://example.test/msx/tv.json');
  assert.equal(fallback.find(x=>x.id==='filmix').action,tiles.find(x=>x.id==='filmix').action);
  assert.equal(tiles.find(x => x.id === 'filmix').action, 'menu:https://film.example.test/');
  assert.equal(tiles.filter(x => x.focus).length, 1);
  assert.deepEqual(tiles.map(x=>x.id),['tv','filmix']);
  assert.equal(tiles.find(x => x.id === 'tv').image, 'https://example.test/msx/art/tv.svg?v=8');
  assert.match(tiles.find(x => x.id === 'filmix').color, /^#[0-9A-F]{6}$/);
});
test('HTTPS launcher exposes only a static restricted Kino Lab, with rollback', async t => {
  for (const [env, enabled] of [
    [{PUBLIC_BASE_URL:'https://example.test'}, true],
    [{PUBLIC_BASE_URL:'https://example.test', KINO_LAB_ENABLED:'0'}, false],
    [{PUBLIC_BASE_URL:'http://example.test'}, false],
  ]) {
    const server = createServer({...env, FILMIX_ACTION:'menu:https://film.example.test/'});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port;
    const items = (await (await fetch(base+'/msx/home.json')).json()).pages[0].items;
    assert.deepEqual(items.map(i=>i.id), enabled ? ['tv','filmix','kino-lab'] : ['tv','filmix']);
    assert.equal(items[0].action,'link:'+env.PUBLIC_BASE_URL+'/msx/web-tv?from=msx');
    assert.equal(items[1].action,'menu:https://film.example.test/');
    const response = await fetch(base+'/msx/kino-lab?v=1');
    assert.equal(response.status, enabled ? 200 : 404);
    if (!enabled) continue;
    assert.equal(items[2].action,'link:https://example.test/msx/kino-lab');
    assert.deepEqual(items.map(i=>i.layout),['0,1,4,4','4,1,4,4','8,1,4,4']);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const csp=response.headers.get('content-security-policy');
    assert.match(csp,/script-src 'sha256-/);
    assert.match(csp,/connect-src https:\/\/storage.googleapis.com https:\/\/cwip-shaka-proxy.appspot.com;/);
    assert.match(csp,/form-action 'none'/);
    assert.match(await response.text(), /Widevine DRM/);
    assert.equal((await fetch(base+'/msx/kino-lab',{method:'POST'})).status,405);
    assert.equal((await fetch(base+'/msx/kino-lab',{method:'HEAD'})).status,200);
    assert.equal((await fetch(base+'/msx/web-tv/catalog')).status,401);
  }
});
test('parse M3U attributes, commas and skip unsafe protocols', () => {
  const list = parseM3u('#EXTM3U\r\n#EXTINF:-1 group-title="News, local",Channel, HD\r\nhttps://example.test/live.m3u8\r\n#EXTINF:-1,Bad\r\nfile:///tmp/test\r\n');
  assert.deepEqual(list, [{name:'Channel, HD',group:'News, local',url:'https://example.test/live.m3u8'}]);
  assert.equal(channelPage(list).items[0].action, 'video:https://example.test/live.m3u8');
  assert.equal(channelPage([]).items[0].id, 'empty');
});
test('display names may contain quotes and attribute-like text', () => {
  const [channel] = parseM3u('#EXTINF:-1 group-title = "Local, HD",The 12" Show tvg-id="caption"\nhttps://example.test/live');
  assert.deepEqual(channel, {name:'The 12" Show tvg-id="caption"', group:'Local, HD', url:'https://example.test/live'});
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
  assert.equal(launcher.pages[0].items.find(x=>x.id==='tv').action,'link:http://localhost:8080/msx/web-tv?from=msx');
  assert.equal(launcher.transparent, 0);
  assert.equal(launcher.ready.action, 'quiet');
  const tv = await fetch(base + '/msx/tv.json');
  assert.equal(tv.headers.get('cache-control'), 'no-store');
  const access = await tv.json();
  assert.equal(access.pages[0].items[0].id, 'setup');
  assert.equal(access.transparent, 0);
  assert.equal(access.ready.action, 'quiet');
  assert.equal((await fetch(base + '/msx/art/tv.svg')).headers.get('content-type'), 'image/svg+xml');
  const playbackShade = await fetch(base + '/msx/art/live-shade.png');
  assert.equal(playbackShade.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await playbackShade.arrayBuffer())[25], 6); // RGBA PNG
  const searchBackground=await fetch(base+'/msx/art/search-bg.png');
  assert.equal(searchBackground.headers.get('content-type'),'image/png');
  assert.equal(Buffer.from(await searchBackground.arrayBuffer()).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal((await fetch(base + '/missing')).status, 404);
  assert.equal((await fetch(base + '/msx/admin/')).status, 404);
  assert.equal((await fetch(base + '/health', {method:'POST'})).status, 405);
  const preflight = await fetch(base + '/msx/access', {method:'OPTIONS', headers:{
    Origin:'https://msx.benzac.de', 'Access-Control-Request-Method':'POST',
    'Access-Control-Request-Headers':'content-type'
  }});
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /content-type/i);
  assert.equal((await fetch(base + '/msx/access', {method:'OPTIONS', headers:{Origin:'https://other.test'}})).status, 403);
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
  const login = await fetch(base+'/msx/access',{method:'POST',body:JSON.stringify({code:'123456789012'})});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const allowed = (await login.json()).response;
  assert.equal(allowed.data.action,'content:data');
  const group = allowed.data.data.items.find(x=>x.id.startsWith('group-'));
  const path = new URL(group.action.slice('content:user:'.length)).pathname;
  assert.equal((await fetch(base+path)).status,401);
  assert.equal((await (await fetch(base+path,{headers:{Cookie:cookie}})).json()).items[0].options.items[1].action,'video:https://example.test/secret/live.m3u8');
  assert.ok(!JSON.stringify(allowed).includes('external.test'));
  for(let i=0;i<10;i++) await submit('999999999999');
  assert.match((await submit('123456789012')).message,/Слишком много/);
});

test('remembered profile survives process restart and logout revokes it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'heysmart-session-'));
  const playlist = join(dir,'test.m3u'), profiles = join(dir,'profiles.json');
  const epgIndex = join(dir, 'epg.json');
  await writeFile(epgIndex, JSON.stringify({cinema:[{title:'Ночной рейс',start:Date.now()-60000,stop:Date.now()+60000}]}));
  await writeFile(playlist, '#EXTM3U\n#EXTINF:-1 group-title="Кино" tvg-id="cinema" tvg-logo="https://images.example.test/logo.png",Cinema\nhttps://example.test/private/live.m3u8\n');
  await writeFile(profiles, JSON.stringify([{name:'Family',code:'123456789012',playlist,epgIndex}]));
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
  const tile = content.items.find(x=>x.id.startsWith('group-'));
  const groupPath = new URL(tile.action.slice('content:user:'.length)).pathname;
  const group = {data:await (await fetch(base+groupPath,{headers:{Cookie:cookie}})).json()};
  assert.equal(group.data.items[0].image,'https://images.example.test/logo.png');
  assert.equal(group.data.items[0].options.items[1].action,'video:https://example.test/private/live.m3u8');
  assert.equal(content.transparent, 0);
  assert.equal(content.ready.action, 'quiet');
  assert.equal(group.data.transparent, 2);
  const options = group.data.items[0].options.items;
  const favoritePath = new URL(options[0].action.replace('execute:user:','')).pathname;
  const rememberPath = new URL(group.data.items[0].action.replace('execute:user:','')).pathname;
  const post = async (path, authenticated) => (await (await fetch(base+path,{method:'POST',headers:authenticated?{Cookie:cookie}:{}})).json()).response;
  assert.equal((await post(favoritePath,false)).status,400);
  assert.equal((await post(favoritePath,true)).status,200);
  const remembered = (await post(rememberPath,true)).data;
  assert.equal(remembered.action,options[1].action);
  const normal = (await post(rememberPath+'?from=list',true)).data;
  assert.equal(normal.action,options[1].action);
  assert.equal(normal.data.properties['tizen:display:mode'],'PLAYER_DISPLAY_MODE_FULL_SCREEN');
  assert.equal(remembered.data.properties['tizen:display:mode'],'PLAYER_DISPLAY_MODE_FULL_SCREEN');
  assert.equal(options[1].properties['tizen:display:mode'],'PLAYER_DISPLAY_MODE_FULL_SCREEN');
  assert.equal(normal.data.properties['control:action'], options[1].properties['control:action']);
  const liveChannel = group.data.items[0];
  const panelPath = rememberPath.replace('/remember/', '/player/');
  assert.equal(liveChannel.properties['control:action'], normal.data.properties['control:action']);
  assert.equal(remembered.data.playerLabel,'Cinema');
  const channelsPath = panelPath + '?view=channels';
  assert.equal(remembered.data.properties['control:action'], '[delay:iptv-background:cancel|trigger:background:none|player:content:user:https://example.test' + channelsPath + ']');
  assert.equal(remembered.data.properties['trigger:back'], remembered.data.properties['control:action']);
  assert.equal(normal.data.properties['control:action'], remembered.data.properties['control:action']);
  assert.equal(normal.data.properties['trigger:back'], remembered.data.properties['control:action']);
  assert.equal((await fetch(base+channelsPath)).status,401);
  const playerChannels = await (await fetch(base+channelsPath,{headers:{Cookie:cookie}})).json();
  assert.equal(playerChannels.type,'list');
  assert.deepEqual(playerChannels.ready,{action:'data',data:{actions:[{action:'settings:animate:2'},{action:'trigger:foreground:shot:[player:stop|back|content:user:https://example.test/msx/tv.json]'}]}});
  const focusedChannel = playerChannels.items.find(item=>item.focus);
  assert.equal(focusedChannel.action, liveChannel.action);
  assert.equal((await fetch(base+panelPath)).status,401);
  assert.equal((await post(panelPath,false)).status,400);
  assert.equal((await fetch(base+'/msx/player/'+'0'.repeat(32),{headers:{Cookie:cookie}})).status,404);
  const getPanel = async suffix => (await (await fetch(base+panelPath+suffix,{headers:{Cookie:cookie}})).json()).pages[0].items;
  const panel = await getPanel('?list=1');
  assert.deepEqual(panel.map(item=>item.id),['programme','favorite']);
  assert.deepEqual(panel.filter(item=>item.action).map(item=>item.id),['favorite']);
  assert.equal(panel[0].headline,'{str:#FFFFFF:Ночной рейс}');
  assert.match(panel[0].text,/В эфире.*Cinema/);
  assert.equal(panel[1].headline,'★ В избранном');
  assert.doesNotMatch(JSON.stringify(panel),/private\/live/);
  assert.equal((await post(panelPath,true)).data.action,'reload:content');
  assert.equal((await getPanel(''))[1].headline,'☆ В избранное');
  assert.equal((await post(panelPath,true)).data.action,'reload:content');
  assert.equal((await getPanel(''))[1].headline,'★ В избранном');
  const searchPath = '/msx/search?input=Cinema&offset=0&limit=36';
  assert.equal((await (await fetch(base+searchPath)).json()).items.length,0);
  const found = await (await fetch(base+searchPath,{headers:{Cookie:cookie}})).json();
  assert.equal(found.items.length,1);
  assert.equal(found.items[0].action,group.data.items[0].action);
  assert.equal(content.items.find(x=>x.id==='search').action,'[settings:rounded_style:1|content:user:https://example.test/msx/search/ui]');
  const begin=await fetch(base+'/msx/search/start',{method:'POST',headers:{Cookie:cookie}});
  const launch=(await begin.json()).response.data.action;
  assert.ok(launch.includes('&credentials'));
  const grant=/[?&]grant=([a-f0-9]{48})/.exec(launch)?.[1];
  assert.ok(grant);
  const pluginPath=searchPath+'&grant='+grant;
  const pluginResult=await (await fetch(base+pluginPath)).json();
  assert.equal(pluginResult.items.length,1);
  assert.equal(pluginResult.items[0].action,'execute:user:https://example.test'+rememberPath);
  assert.equal(pluginResult.items[0].options,undefined);
  assert.ok(!JSON.stringify(pluginResult).includes('/private/live.m3u8'));
  assert.equal((await (await fetch(base+searchPath+'&grant='+'0'.repeat(48))).json()).items.length,0);
  const unauthenticatedStart=await fetch(base+'/msx/search/start',{method:'POST'});
  assert.equal((await unauthenticatedStart.json()).response.status,400);
  const uiPath='/msx/search/ui';
  const ui=async()=> (await (await fetch(base+uiPath,{headers:{Cookie:cookie}})).json()).pages[0].items;
  const invoke=async item=>{
    const url=new URL(item.action.slice('execute:user:'.length));
    return (await (await fetch(base+url.pathname+url.search,{method:'POST',headers:{Cookie:cookie}})).json()).response;
  };
  const anonymousUI=await (await fetch(base+uiPath)).json();
  assert.equal(anonymousUI.pages[0].items[0].id,'setup');
  assert.equal((await (await fetch(base+uiPath+'/key?op=clear',{method:'POST'})).json()).response.status,400);
  assert.equal((await invoke((await ui()).find(i=>i.id==='language'))).data.action,'reload:content');
  for(const letter of ['C','I','N']){
    const key=(await ui()).find(i=>i.id.startsWith('key-')&&i.headline===letter);
    assert.equal((await invoke(key)).data.action,'reload:content');
  }
  const result=(await ui()).find(i=>i.id==='result-0');
  assert.equal(result.headline.replace('★ ',''),'Cinema');
  assert.deepEqual((await invoke(result)).data, remembered);
  const fav=result.options.items[0];
  assert.equal((await invoke(fav)).data.action,'reload:content');
  assert.equal((await invoke(fav)).data.action,'reload:content');
  assert.equal((await invoke((await ui()).find(i=>i.id==='clear'))).data.action,'reload:content');
  assert.equal((await ui()).find(i=>i.id==='recent-0').headline,'cin');
  await stop(); base=await start();
  const webAfterRestart=await fetch(base+'/msx/web-tv/catalog',{headers:{Cookie:cookie}});
  assert.equal(webAfterRestart.status,200);
  assert.equal((await webAfterRestart.json()).groups[0].channels[0].name,'Cinema');
  assert.equal((await fetch(base+'/msx/web-tv/catalog')).status,401);
  assert.equal((await (await fetch(base+pluginPath)).json()).items.length,0);
  const get=async value=>(await fetch(base+'/msx/tv.json',{headers:value?{Cookie:value}:{}})).text();
  assert.ok((await get(cookie)).includes('/private/live.m3u8'));
  const saved = JSON.parse(await get(cookie)).items;
  assert.equal(saved.find(x=>x.id==='favorites').data.items[0].action,group.data.items[0].action);
  assert.ok(!saved.some(x=>x.id==='recent'));
  const privateHome=await (await fetch(base+'/msx/home.json',{headers:{Cookie:cookie}})).json();
  assert.deepEqual(privateHome.pages[0].items.map(x=>x.id),['tv','filmix','kino-lab']);
  assert.ok(!JSON.stringify(privateHome).includes('/private/live.m3u8'));
  const publicHome=await (await fetch(base+'/msx/home.json')).json();
  assert.deepEqual(publicHome.pages[0].items.map(x=>x.id),['tv','filmix','kino-lab']);
  assert.equal((await post(favoritePath,true)).status,200);
  assert.equal(JSON.parse(await get(cookie)).items.find(x=>x.id==='favorites').data.items[0].id,'empty');
  assert.ok(!(await get()).includes('/private/live.m3u8'));
  assert.ok(!(await get('__Secure-heysmart_tv='+'a'.repeat(64))).includes('/private/live.m3u8'));
  assert.equal((await fetch(base+'/msx/logout',{method:'POST',headers:{Cookie:cookie,Origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(base+groupPath,{headers:{Cookie:cookie}})).status,200);
  const logout=await fetch(base+'/msx/logout',{method:'POST',headers:{Cookie:cookie,Origin:'https://msx.benzac.de'}});
  assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
  assert.equal((await fetch(base+groupPath,{headers:{Cookie:cookie}})).status,401);
  const second=await fetch(base+'/msx/access',{method:'POST',body:JSON.stringify({code:'123456789012'})});
  const secondCookie=second.headers.get('set-cookie').split(';')[0];
  await writeFile(profiles,JSON.stringify([{name:'Family',code:'999999999999',playlist}]));
  assert.equal((await fetch(base+groupPath,{headers:{Cookie:secondCookie}})).status,401);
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
  const invalid = {title:'Invalid', start:0, stop:1e25};
  assert.equal(currentProgram({abc:[invalid]},'abc',now),null);
  assert.match(guidePreview(channel,{abc:[invalid,programme]},now).text,/News/);
});

test('search, favorites and recent selections distinguish streams with identical labels', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'heysmart-variants-'));
  const playlist = join(dir, 'tv.m3u'), profiles = join(dir, 'profiles.json');
  const profile = {name:'Test', code:'000000000001', playlist};
  const urls = ['a/live?token=1','b/live?edition=1','b/live?edition=2'];
  const writePlaylist = entries => writeFile(playlist, entries.map(path =>
    '#EXTINF:-1,News\nhttps://example.test/' + path).join('\n'));
  await writePlaylist(urls);
  await writeFile(profiles, JSON.stringify([profile]));
  const server = createServer({PUBLIC_BASE_URL:'https://example.test', TV_PROFILES_FILE:profiles});
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const login = body => fetch(base+'/msx/access', {method:'POST', body});
  assert.equal((await (await login('x'.repeat(8192))).json()).response.status, 400);
  const auth = await login(JSON.stringify({code:profile.code}));
  const headers = {Cookie:auth.headers.get('set-cookie').split(';')[0]};
  const view = async path => (await fetch(base+path, {headers})).json();
  const action = async option => {
    const url = new URL(option.action.slice('execute:user:'.length));
    return (await (await fetch(base+url.pathname+url.search,{method:'POST',headers})).json()).response.data;
  };
  const category = (await view('/msx/tv.json')).items.find(i => i.id.startsWith('group-'));
  const categoryPath = new URL(category.action.slice('content:user:'.length)).pathname;
  const items = (await view(categoryPath)).items;
  assert.equal(new Set(items.map(i => i.options.items[0].action)).size, 3);
  for (const item of items) assert.equal((await action(item)).action, item.options.items[1].action);
  const playPath = item => { const url=new URL(item.action.slice('execute:user:'.length)); return url.pathname+url.search; };
  assert.equal((await (await fetch(base+playPath(items[0]),{method:'POST'})).json()).response.status,400);
  assert.equal((await fetch(base+playPath(items[0]),{headers})).status,404);
  assert.equal((await action(items[0])).action,items[0].options.items[1].action);
  assert.deepEqual((await view(categoryPath)).items.map(i=>i.action),[items[0],items[2],items[1]].map(i=>i.action));
  assert.equal((await action(items[1])).action,items[1].options.items[1].action);
  assert.deepEqual((await view(categoryPath)).items.map(i=>i.action),[items[1],items[0],items[2]].map(i=>i.action));
  await action(items[0].options.items[0]);
  const first = await view('/msx/search?input=news&limit=1');
  const second = await view('/msx/search?input=news&limit=1&offset=1');
  assert.notEqual(first.items[0].id, second.items[0].id);
  assert.equal(second.items[0].action, items[1].action);
  await writePlaylist(['a/live?token=2']);
  const favorites = (await view('/msx/tv.json')).items.find(i => i.id === 'favorites');
  assert.equal(favorites.data.items[0].options.items[1].action,'video:https://example.test/a/live?token=2');
  await writePlaylist([]);
  assert.ok((await view('/msx/tv.json')).items.some(i => i.id === 'logout'));
  await writePlaylist(urls);
  await writeFile(profiles, JSON.stringify([profile,{...profile,name:'Other'}]));
  assert.equal((await (await login(JSON.stringify({code:profile.code}))).json()).response.status, 400);
  assert.ok((await view('/msx/tv.json')).pages);
});

test('single column, focused guide, progress and name search', () => {
  const now=Date.now();
  const channel={name:'Кино HD',group:'Кино',tvgId:'abc',url:'https://example.test/one.m3u8'};
  const second={name:'Первый канал',group:'Общие',url:'https://example.test/two.m3u8'};
  const guide={abc:[{title:'Фильм сейчас',start:now-60000,stop:now+60000},{title:'Следующий фильм',start:now+60000,stop:now+120000}]};
  const page=channelPage([channel,second],'Кино','https://example.test',{guide,state:{favorites:[],recent:[]}});
  assert.equal(page.template.area,'0,0,6,1');
  assert.equal(page.preload,'none');
  assert.equal(page.preselect,false);
  assert.equal(channelPage(Array(1024).fill(channel),'Кино','https://example.test').template.area,'0,0,6,1');
  assert.equal(channelPage(Array(1024).fill(channel)).template.area,'0,0,6,1');
  const longList = channelPage(Array(5000).fill(channel));
  assert.equal(longList.template.area,'0,0,6,5');
  assert.equal(longList.preload,'none');
  assert.equal(longList.items.length,5000);
  assert.equal(page.template.enumerate,false);
  assert.deepEqual(page.ready,{action:'data',data:{actions:[{action:'settings:animate:2'},{action:'trigger:foreground:shot:[player:stop|back]'}]}});
  assert.equal(page.overlay.items[0].layout,'6,0,6,6');
  assert.match(page.items[0].text,/Фильм сейчас/);
  assert.ok(page.items[0].progress>0 && page.items[0].progress<1);
  assert.equal(page.items[0].live.type,'schedule');
  assert.equal(page.items[0].selection.action,'delay:channel-guide:0.35:update:content:overlay:guide');
  assert.match(page.items[0].selection.data.text,/Следующий фильм/);
  const long = channelPage(Array(10).fill(channel),'Кино','https://example.test');
  assert.deepEqual(long.ready,page.ready);
  assert.doesNotMatch(JSON.stringify(long),/interaction:load|heysmart-channel-focus/);
  assert.equal(page.items[1].progress,-1);
  assert.equal(page.items[1].image,undefined);
  assert.equal(page.template.color,'#151E2B');
  assert.equal(page.overlay.items[0].image,undefined);
  assert.equal(page.overlay.items[0].color,'#101923');
  assert.equal(page.items[0].action,'execute:user:https://example.test/msx/remember/'+channelId(channel)+'?from=list');
  assert.equal(page.items[0].options.items[1].action,'video:'+channel.url);
  assert.equal(page.items[0].properties['trigger:load'],'[delay:iptv-background:cancel|player:hide|trigger:background:delay:iptv-background:0.2:quiet]');
  const controls = page.items[0].properties;
  assert.equal(controls['tizen:display:mode'],'PLAYER_DISPLAY_MODE_FULL_SCREEN');
  assert.equal(controls['control:action'], '[delay:iptv-background:cancel|trigger:background:none|player:content:user:https://example.test/msx/player/'+channelId(channel)+'?view=channels]');
  assert.equal(controls['trigger:back'], controls['control:action']);
  assert.equal(controls['trigger:player'],
    '[delay:iptv-background:cancel|trigger:background:none|trigger:foreground:shot:player:content:user:https://example.test/msx/player/' + channelId(channel) + '?view=channels|player:content:user:https://example.test/msx/player/' + channelId(channel) + ']');
  assert.equal(controls['control:type'], 'extended');
  assert.equal(controls['progress:display'], false);
  for (const button of ['content','restart','prev','rewind','play_pause','forward','next','speed','eject']) {
    assert.equal(controls['button:' + button + ':display'], false, button);
  }
  assert.deepEqual(findChannels([channel,second],'КИНО hd'),[channel]);
  assert.deepEqual(findChannels([second],'первый'),[second]);
  assert.deepEqual(findChannels([second],'   '),[]);
  assert.equal(guidePreview(channel,guide,now).headline,channel.name);
});

test('native keyboard updates suggestions for Russian, English, numbers and paging', () => {
  const base='https://example.test';
  const channels=Array.from({length:8},(_,i)=>({name:'Теория '+(i+1),group:'Кино',url:base+'/channel/'+i}));
  const state=newSearchState();
  const page=()=>nativeSearchPage(base,channels,state).pages[0].items;
  const press=label=>{
    const button=page().find(i=>i.id.startsWith('key-')&&i.headline===label);
    assert.ok(button);
    assert.equal(applySearchKey(state,button.id),true);
  };
  press('Т'); press('Е'); press('О');
  assert.equal(state.query,'тео');
  assert.equal(page().filter(i=>i.id.startsWith('result-')).length,3);
  assert.equal(page().find(i=>i.id==='result-0').headline,'Теория 1');
  applySearchKey(state,'next');
  assert.equal(page().filter(i=>i.id.startsWith('result-')).length,3);
  applySearchKey(state,'next');
  assert.equal(page().filter(i=>i.id.startsWith('result-')).length,2);
  applySearchKey(state,'delete');
  assert.equal(state.query,'те');
  assert.equal(state.offset,0);
  applySearchKey(state,'clear');
  applySearchKey(state,'language');
  press('A');
  assert.equal(state.query,'a');
  applySearchKey(state,'language');
  press('1');
  assert.equal(state.query,'a1');
  assert.equal(applySearchKey(state,'key-99'),false);
  assert.ok(page().some(i=>i.id==='empty-results'));
  applySearchKey(state,'clear');
  state.recent=['теория'];
  assert.ok(page().some(i=>i.id==='recent-0'));
  applySearchKey(state,'recent-0');
  assert.equal(state.query,'теория');
  assert.equal(page().find(i=>i.id==='search-field').text,'');
  assert.ok(page().filter(i=>i.id.startsWith('result-')).every(i=>i.layout.endsWith(',7,2')&&i.truncation==='headline|text'));
  const layouts=page().map(i=>i.layout.split(',').map(Number));
  for (let i=0;i<layouts.length;i++) {
    const [x,y,w,h]=layouts[i];
    assert.ok(x>=0&&y>=0&&x+w<=16&&y+h<=8);
    for(let j=0;j<i;j++){
      const [a,b,c,d]=layouts[j];
      assert.ok(x+w<=a||a+c<=x||y+h<=b||b+d<=y);
    }
  }
});

test('every displayed search key enters its label once in each layout', () => {
  const characters = {ru:'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', en:'ABCDEFGHIJKLMNOPQRSTUVWXYZ', num:'0123456789-+._'};
  for (const [mode, expected] of Object.entries(characters)) {
    const state = {...newSearchState(), mode};
    const items = nativeSearchPage('https://example.test', [], state).pages[0].items;
    const keys = items.filter(item => item.id.startsWith('key-'));
    assert.deepEqual(keys.map(key => key.headline).sort(), Array.from(expected).sort());
    for (const key of keys) {
      state.query = '';
      assert.ok(applySearchKey(state, new URL(key.action.slice('execute:user:'.length)).searchParams.get('op')));
      assert.equal(state.query, key.headline.toLowerCase());
    }
  }
});

test('search layout has no overlaps in all keyboard and result states', () => {
  const base='https://example.test';
  const channels=Array.from({length:10},(_,i)=>({name:'Cinema '+i,group:'Movies',url:base+'/channel/'+i}));
  for(const mode of ['ru','en','num']) for(const query of ['','cin','none']) for(const recent of [[],['cin','news']]){
    const page=nativeSearchPage(base,channels,{...newSearchState(),mode,query,recent});
    assert.equal(page.background,base+'/msx/art/midnight.png?v=1');
    assert.equal(page.transparent,0);
    assert.equal(page.ready.action,'quiet');
    const layouts=page.pages[0].items.map(i=>i.layout.split(',').map(Number));
    for(let i=0;i<layouts.length;i++){
      const [x,y,w,h]=layouts[i];
      assert.ok(x>=0&&y>=0&&x+w<=16&&y+h<=8);
      for(let j=0;j<i;j++){
        const [a,b,c,d]=layouts[j];
        assert.ok(x+w<=a||a+c<=x||y+h<=b||b+d<=y);
      }
    }
  }
});

test('Midnight theme has valid artwork, private quick actions and no decorative image in channel text', async () => {
  const {backgroundPng,heroArt,midnight}=await import('./theme.mjs');
  const {inflateSync}=await import('node:zlib');
  assert.equal(backgroundPng.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const width=backgroundPng.readUInt32BE(16),height=backgroundPng.readUInt32BE(20);
  const compressed=[];
  for(let offset=8;offset<backgroundPng.length;){
    const size=backgroundPng.readUInt32BE(offset);
    const type=backgroundPng.toString('ascii',offset+4,offset+8);
    if(type==='IDAT')compressed.push(backgroundPng.subarray(offset+8,offset+8+size));
    offset+=size+12;
  }
  assert.equal(inflateSync(Buffer.concat(compressed)).length,(width*3+1)*height);
  assert.ok(backgroundPng.length<100000);
  assert.match(heroArt('tv'),/repeatCount="2"/);
  const c={name:'Test',group:'Кино',url:'https://example.test/private/index.m3u8'};
  const data=home('https://example.test',null,[c]);
  assert.deepEqual(data.pages[0].items.map(x=>x.id),['tv','filmix']);
  assert.ok(!JSON.stringify(data).includes('/private/index.m3u8'));
  assert.equal(channelPage([c],'Кино','https://example.test').template.color,midnight.surface);
});

test('guide descriptions, safe XMLTV logos and stable channel numbering', () => {
  const now=Date.now();
  const c={name:'Cinema',group:'Кино',number:37,tvgId:'c',url:'https://example.test/live'};
  const p={title:'Film',description:'A detailed {description} of the current film',icon:'https://images.example.test/c.png',start:now-1000,stop:now+60000};
  const extras={state:{favorites:[],recent:[]},guide:{c:[p]}};
  const row=()=>channelPage([c],'Кино','https://example.test',extras).items[0];
  assert.equal(row().headline,'37 · Cinema');
  assert.equal(row().image,p.icon);
  assert.match(row().selection.data.text,/A detailed description of the current film/);
  for (const icon of ['http://images.example.test/c.png','https://user:secret@images.example.test/c.png','https://images.example.test/c.png?token=secret','javascript:alert(1)']) {
    p.icon=icon;
    assert.equal(row().image,undefined);
  }
  c.logo='https://images.example.test/preferred.png';
  assert.equal(row().image,c.logo);
  assert.equal(parseM3u('#EXTINF:-1 tvg-chno="42",Cinema\nhttps://example.test/live')[0].number,42);
});

test('current programme prefers description only from identical programme records',()=>{
  const first={title:'Film',start:1000,stop:10000};
  const other={...first,title:'Different film',description:'Wrong description'};
  const differentTime={...first,start:2000,description:'Different broadcast'};
  const richer={...first,description:'Actual film description'};
  assert.equal(currentProgram({c:[first,other,differentTime]},'c',3000),first);
  assert.equal(currentProgram({c:[first,other,richer]},'c',3000),richer);
  assert.equal(currentProgram({c:[{...first,description:'Original'},richer]},'c',3000).description,'Original');
});

test('legacy fallback is explicit and leaves the web client available',async t=>{
  const server=createServer({PUBLIC_BASE_URL:'http://localhost:8080',TV_NATIVE_FALLBACK:'1',FILMIX_ACTION:'menu:https://film.example.test/'});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const home=await(await fetch(base+'/msx/home.json')).json();
  assert.equal(home.pages[0].items.find(x=>x.id==='tv').action,'content:user:http://localhost:8080/msx/tv.json');
  assert.equal(home.pages[0].items.find(x=>x.id==='filmix').action,'menu:https://film.example.test/');
  assert.equal((await fetch(base+'/msx/web-tv')).status,200);
});

test('playback device is scoped to gateway manifests without altering channel IDs', () => {
  const url = 'https://example.test/'+'a'.repeat(32)+'/channel/'+'b'.repeat(20)+'/index.m3u8?device=old&quality=hd';
  const channel = {url, streamId:'existing-id', aliases:['existing-id']};
  const result = withPlaybackDevice(channel, 'sergey');
  assert.equal(new URL(result.url).searchParams.get('device'), 'sergey');
  assert.equal(new URL(result.url).searchParams.get('quality'), 'hd');
  assert.equal(result.streamId, channel.streamId);
  assert.deepEqual(result.aliases, channel.aliases);
  assert.equal(channel.url, url);
  for (const device of [undefined,'bad&value','x'.repeat(65)]) assert.equal(withPlaybackDevice(channel,device), channel);
  const other = {url:'https://example.test/other.m3u8'};
  assert.equal(withPlaybackDevice(other,'sergey'),other);
  const session = {url:url+'&session=abc'};
  assert.equal(withPlaybackDevice(session,'sergey'),session);
});

test('Sergey profile uses tagged playback while parents retain the shared playlist and channel identity', async t => {
  const dir = await mkdtemp(join(tmpdir(),'heysmart-device-'));
  const playlist = join(dir,'shared.m3u'), profiles = join(dir,'profiles.json');
  const url = 'https://example.test/'+'a'.repeat(32)+'/channel/'+'b'.repeat(20)+'/index.m3u8';
  await writeFile(playlist,'#EXTM3U\n#EXTINF:-1 group-title="Кино",Cinema\n'+url+'\n');
  const config = [{name:'Sergey',code:'123456789012',playlist},{name:'Родители',code:'123456789013',playlist}];
  await writeFile(profiles,JSON.stringify(config));
  const server = createServer({PUBLIC_BASE_URL:'https://example.test',TV_PROFILES_FILE:profiles});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const login=async code=>(await fetch(base+'/msx/access',{method:'POST',body:JSON.stringify({code})})).headers.get('set-cookie').split(';')[0];
  const mine=await login(config[0].code), parents=await login(config[1].code);
  const channel=async cookie=>{
    const response=await fetch(base+'/msx/web-tv/catalog',{headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    return (await response.json()).groups.find(g=>g.name==='Кино').channels[0];
  };
  const before=await channel(mine);
  const play=async (cookie,id)=>{
    const response=await fetch(base+'/msx/web-tv/play/'+id,{method:'POST',headers:{Cookie:cookie}});
    assert.equal(response.status,200);
    return (await response.json()).url;
  };
  assert.equal(await play(mine,before.id),url);
  config[0].playbackDevice='sergey';
  await writeFile(profiles,JSON.stringify(config));
  assert.equal((await channel(mine)).id,before.id);
  assert.equal((await channel(parents)).id,before.id);
  assert.equal(await play(mine,before.id),url+'?device=sergey');
  assert.equal(await play(parents,before.id),url);
});
