import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { home, parseM3u, channelPage, createServer, parseFilmixAction } from './server.mjs';

test('native launcher uses two selectable service cards', () => {
  const tiles = home('https://example.test', 'menu:https://film.example.test/').pages[0].items;
  assert.equal(tiles.find(x => x.id === 'tv').action, 'content:https://example.test/msx/tv.json');
  assert.equal(tiles.find(x => x.id === 'filmix').action, 'menu:https://film.example.test/');
  assert.equal(tiles.filter(x => x.focus).length, 1);
  assert.equal(tiles.filter(x => x.action).length, 2);
  assert.equal(tiles.find(x => x.id === 'tv').image, 'https://example.test/msx/art/tv.svg');
  assert.match(tiles.find(x => x.id === 'filmix').color, /^#[0-9A-F]{6}$/);
});
test('parse M3U attributes, commas and skip unsafe protocols', () => {
  const list = parseM3u('#EXTM3U\r\n#EXTINF:-1 group-title="News, local",Channel, HD\r\nhttps://example.test/live.m3u8\r\n#EXTINF:-1,Bad\r\nfile:///tmp/test\r\n');
  assert.deepEqual(list, [{name:'Channel, HD',group:'News, local',url:'https://example.test/live.m3u8'}]);
  assert.equal(channelPage(list).items[0].action, 'video:https://example.test/live.m3u8');
  assert.equal(channelPage([]).items.length, 0);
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
  assert.ok(page.includes('execute:code:'));
  assert.ok(!page.includes('/secret/'));
  assert.equal((await fetch(base+'/msx/access?code=123456789012')).status,404);
  const submit = async code => (await (await fetch(base+'/msx/access',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:JSON.stringify({code})})).json()).response;
  const denied = await submit('999999999999');
  assert.equal(denied.status,400);
  assert.match(denied.message,/Неверный код/);
  assert.ok(!JSON.stringify(denied).includes('/secret/'));
  const allowed = await submit('123456789012');
  assert.equal(allowed.data.action,'content:data');
  assert.equal(allowed.data.data.items[0].data.items[0].action,'video:https://example.test/secret/live.m3u8');
  assert.ok(!JSON.stringify(allowed).includes('external.test'));
  for(let i=0;i<10;i++) await submit('999999999999');
  assert.match((await submit('123456789012')).message,/Слишком много/);
});
