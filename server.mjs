import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const VERSION = '0.1.0';
const tile = (id, layout, title, icon, color, action, extra = {}) =>
  ({ id, type: 'teaser', layout, title, icon, iconSize: 'extra-large', round: true, color, action, ...extra });

export function home(base, filmix) {
  return { type: 'pages', headline: 'HeySmart TV', extension: 'ДОМАШНИЙ КИНОЗАЛ',
    pages: [{ items: [
      { id: 'intro', type: 'space', layout: '0,0,12,1', headline: 'Что смотрим сегодня?', text: 'Выберите сервис с помощью пульта.' },
      tile('tv', '0,1,6,4', 'Телевидение', 'live-tv', '#174A69', 'content:' + base + '/msx/tv.json',
        { titleFooter: 'Прямой эфир · Каналы', focus: true }),
      tile('filmix', '6,1,6,4', 'Filmix', 'movie', '#49356C', filmix ? 'link:' + filmix : 'info:Укажите FILMIX_URL на сервере',
        { titleFooter: 'Фильмы · Сериалы' }),
      { id: 'help', type: 'button', layout: '0,5,12,1', label: 'О приложении', icon: 'info-outline', iconSize: 'small',
        action: 'info:HeySmart TV ' + VERSION + ' · OK — открыть, Back — назад' }
    ] }] };
}

export function parseM3u(text) {
  const result = [];
  let pending = null;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const m = line.match(/,(?=(?:[^"]*"[^"]*")*[^"]*$)(.*)$/);
      pending = { name: (m?.[1] || '').trim(), group: line.match(/group-title="([^"]*)"/i)?.[1] || 'Другие' };
    } else if (line && !line.startsWith('#')) {
      if (pending?.name) {
        try {
          const url = new URL(line);
          if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) result.push({ ...pending, url: url.href });
        } catch { /* ignore malformed URLs */ }
      }
      pending = null;
    }
  }
  return result;
}
const safeText = value => value.replace(/[{}]/g, '').slice(0, 120);
export function channelPage(channels) {
  if (!channels.length) return { type: 'pages', headline: 'Телевидение', pages: [{ items: [
    tile('setup', '0,1,12,3', 'Подключите свой плейлист', 'live-tv', 'msx-glass', 'info:Укажите TV_PLAYLIST_FILE на сервере')
  ] }] };
  return { type: 'pages', headline: 'Телевидение', extension: channels.length + ' каналов',
    template: { type: 'default', layout: '0,0,3,2', color: 'msx-glass', icon: 'live-tv', round: true },
    items: channels.map((c, i) => ({ id: 'channel-' + i, title: safeText(c.name), titleFooter: safeText(c.group),
      playerLabel: safeText(c.name), action: 'video:' + c.url })) };
}

export function createServer(env = process.env) {
  const base = new URL(env.PUBLIC_BASE_URL || 'http://127.0.0.1:' + (env.PORT || 8080));
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.username || base.password || base.search || base.hash)
    throw new Error('PUBLIC_BASE_URL must be an HTTP(S) origin');
  const filmix = env.FILMIX_URL ? new URL(env.FILMIX_URL) : null;
  if (filmix && (filmix.protocol !== 'https:' || filmix.username || filmix.password)) throw new Error('FILMIX_URL must be HTTPS');
  if (env.TV_PLAYLIST_FILE && env.TV_PRIVATE_NETWORK !== '1')
    throw new Error('Private playlists require TV_PRIVATE_NETWORK=1 and a trusted LAN; never expose publicly');
  return http.createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': env.MSX_ORIGIN || 'https://msx.benzac.de' });
      res.end(JSON.stringify(data));
    };
    if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
    try {
      switch (new URL(req.url, 'http://localhost').pathname) {
        case '/health': return send(200, { ok: true, version: VERSION });
        case '/msx/start.json': return send(200, { name: 'HeySmart TV', version: VERSION, parameter: 'content:' + base.origin + '/msx/home.json' });
        case '/msx/home.json': return send(200, home(base.origin, filmix?.href));
        case '/msx/tv.json': {
          const text = env.TV_PLAYLIST_FILE ? await readFile(env.TV_PLAYLIST_FILE, 'utf8') : '';
          return send(200, channelPage(parseM3u(text)));
        }
        default: return send(404, { error: 'Not found' });
      }
    } catch {
      return send(503, { error: 'Content temporarily unavailable' });
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1');
}
