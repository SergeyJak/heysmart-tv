import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createServer } from './server.mjs';

test('TV access page reveals only the selected profile code to an authenticated administrator', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'heysmart-admin-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const password = 'a'.repeat(64);
  const passwordFile = join(folder, 'admin-password');
  const profilesFile = join(folder, 'profiles.json');
  const profiles = [
    {name: 'Сергей <семья>', code: '012345678901', playlist: '/private/first.m3u'},
    {name: 'Дом', code: '198765432109', playlist: '/private/second.m3u'},
    {name: 'Duplicate', code: '234567890123', playlist: '/private/third.m3u'},
    {name: 'Duplicate again', code: '234567890123', playlist: '/private/fourth.m3u'}
  ];
  await writeFile(passwordFile, password);
  await writeFile(profilesFile, JSON.stringify(profiles));
  const origin = 'https://tv.example.test';
  const server = createServer({PUBLIC_BASE_URL: origin, TV_PROFILES_FILE: profilesFile, TV_ADMIN_PASSWORD_FILE: passwordFile});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/msx/admin/';
  const authorization = 'Basic ' + Buffer.from('admin:' + password).toString('base64');
  const unauthed = await fetch(base, {headers: {Cookie: '__Secure-heysmart_tv=' + 'a'.repeat(64)}});
  assert.equal(unauthed.status, 401);
  assert.match(unauthed.headers.get('www-authenticate'), /^Basic /);
  assert.equal(unauthed.headers.get('access-control-allow-origin'), null);

  const page = await fetch(base, {headers: {Authorization: authorization}});
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await page.text();
  assert.match(html, /Сергей &lt;семья&gt;/);
  assert.match(html, /Дом/);
  assert.doesNotMatch(html, /012345678901|198765432109|234567890123|\/private\/|Duplicate/);
  const ids = Array.from(html.matchAll(/data-profile="([a-f0-9]{64})"/g), match => match[1]);
  assert.equal(ids.length, 2);

  const reveal = (id, headers = {}) => fetch(base + 'code', {
    method: 'POST', headers: {Authorization: authorization, Origin: origin, 'X-TV-Profile': id, ...headers}
  });
  assert.equal((await reveal(ids[0], {Authorization: 'Basic d3Jvbmc='})).status, 401);
  assert.equal((await reveal(ids[0], {Origin: 'https://msx.benzac.de'})).status, 403);
  assert.equal((await fetch(base + 'code', {headers: {Authorization: authorization}})).status, 405);
  for (const [index, id] of ids.entries()) {
    const result = await reveal(id);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), {code: profiles[index].code});
  }

  await writeFile(profilesFile, JSON.stringify(profiles.slice(1)));
  assert.equal((await reveal(ids[0])).status, 404);
  assert.deepEqual(await (await reveal(ids[1])).json(), {code: profiles[1].code});
});
