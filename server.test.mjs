import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { home, parseM3u, channelPage, createServer } from './server.mjs';

test('native launcher uses two selectable service cards', () => {
  const tiles = home('https://example.test', 'https://film.example.test/').pages[0].items;
  assert.equal(tiles.find(x => x.id === 'tv').action, 'content:https://example.test/msx/tv.json');
  assert.equal(tiles.find(x => x.id === 'filmix').action, 'link:https://film.example.test/');
  assert.equal(tiles.filter(x => x.focus).length, 1);
  assert.match(tiles.find(x => x.id === 'filmix').color, /^#[0-9A-F]{6}$/);
});
test('parse M3U attributes, commas and skip unsafe protocols', () => {
  const list = parseM3u('#EXTM3U\r\n#EXTINF:-1 group-title="News, local",Channel, HD\r\nhttps://example.test/live.m3u8\r\n#EXTINF:-1,Bad\r\nfile:///tmp/test\r\n');
  assert.deepEqual(list, [{name:'Channel, HD',group:'News, local',url:'https://example.test/live.m3u8'}]);
  assert.equal(channelPage(list).items[0].action, 'video:https://example.test/live.m3u8');
  assert.equal(channelPage([]).pages[0].items[0].id, 'setup');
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
  assert.equal((await fetch(base + '/missing')).status, 404);
  assert.equal((await fetch(base + '/health', {method:'POST'})).status, 405);
});
