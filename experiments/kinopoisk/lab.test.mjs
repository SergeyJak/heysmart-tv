import test from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import { createLabServer } from './lab.mjs';

test('isolated launcher serves only static public descriptors and health', async (t) => {
  const server = createLabServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const start = await fetch(base + '/msx/start.json');
  assert.equal(start.status, 200);
  assert.equal(start.headers.get('access-control-allow-origin'), '*');
  assert.equal((await start.json()).parameter, 'menu:{PREFIX}{SERVER}/msx/menu.json');
  const menu = await (await fetch(base + '/msx/menu.json')).json();
  assert.deepEqual(menu.menu[0].data.items.map(item => item.action), [
    'link:' + base + '/msx/player.html',
    'system:tvx:launch:ru.kinopoisk.tv',
    'link:https://hd.kinopoisk.ru/',
    'link:window:https://hd.kinopoisk.ru/',
    'link:window:https://www.yandex.ru/support/kinopoisk/ru/viewing/conditions',
  ]);
  for (const [path, expected] of [['/msx/start.json', await (await fetch(base + '/msx/start.json')).json()], ['/msx/menu.json', menu]]) {
    const response = await fetch(base + path + '?v=0.1.165&t=1796756835785');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
  }
  assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true, service: 'kinopoisk-lab' });
  for (const path of ['/channels.m3u', '/epg.xml.gz', '/msx/tv.json', '/msx/admin/', '/proxy', '/msx/menu.json?url=https://example.com', '/msx/menu.json?v=0.1.165&url=https://example.com', '/channels.m3u?v=0.1.165&t=1796756835785']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await fetch(base + '/msx/menu.json', { method: 'POST' })).status, 405);
  const playerAction = menu.menu[0].data.items[0].action;
  assert.ok(!playerAction.includes('{'));
  const forgedHostMenu = await (await fetch(base + '/msx/menu.json', { headers: { Host: 'example.com' } })).json();
  assert.equal(forgedHostMenu.menu[0].data.items[0].action, playerAction);
  const page = await fetch(playerAction.slice('link:'.length) + '?v=0.1.165&t=1');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  for (const id of ['mp4', 'dash', 'drm', 'toggle', 'backward', 'forward', 'stop']) assert.ok(html.includes('id="' + id + '"'));
  assert.doesNotThrow(() => new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]));
  assert.equal((await fetch(base + '/msx/player.html?url=https://example.com')).status, 404);
  assert.equal((await fetch(base + '/msx/player.html', { method: 'POST' })).status, 405);
  const playerHead = await fetch(base + '/msx/player.html', { method: 'HEAD' });
  assert.equal(playerHead.status, 200);
  assert.equal(await playerHead.text(), '');
  const head = await fetch(base + '/msx/menu.json', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(base + '/msx/menu.json', { method: 'OPTIONS' })).status, 204);
});
