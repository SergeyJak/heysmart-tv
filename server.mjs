import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash, timingSafeEqual } from 'node:crypto';

const VERSION = '0.2.0';
const art = {
  background: '<rect width="960" height="540" fill="#0b1019"/><ellipse cx="790" cy="80" rx="420" ry="260" fill="url(#glow)" opacity=".5"/>',
  tv: '<rect width="960" height="540" fill="#102332"/><ellipse cx="780" cy="100" rx="480" ry="390" fill="url(#glow)"/><g fill="none" stroke="#91e6f0" stroke-width="7" opacity=".8"><rect x="535" y="103" width="300" height="183" rx="24"/><path d="M600 321h170M685 286v35"/><path d="M650 154l90 41-90 45z" fill="#91e6f0" stroke="none"/></g>',
  filmix: '<rect width="960" height="540" fill="#211a30"/><ellipse cx="770" cy="100" rx="500" ry="400" fill="url(#glow)"/><g transform="translate(568 94) rotate(-10 135 100)" stroke="#e8c5ff" stroke-width="6" fill="none" opacity=".85"><rect x="0" y="65" width="274" height="175" rx="18"/><path d="M0 65V17h274v48M44 17l33 48m44-48 33 48m44-48 33 48"/><path d="M113 113l66 39-66 39z" fill="#e8c5ff" stroke="none"/></g>'
};
function artwork(name) {
  const color = name === 'filmix' ? '#8052a8' : '#23627b';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><radialGradient id="glow"><stop stop-color="' + color + '"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></radialGradient></defs>' + art[name] + '</svg>';
}
const card = (id, layout, title, color, action, extra = {}) =>
  ({ id, type: 'default', layout, title, round: true, color, action, ...extra });

export function home(base, filmixAction) {
  return { type: 'pages', headline: 'HeySmart TV', extension: 'МЕДИА • ДОМА',
    background: base + '/msx/art/background.svg', transparent: true, cache: false,
    pages: [{ items: [
      { id: 'intro', type: 'space', layout: '0,0,12,1', headline: 'Ваш вечер начинается здесь', text: 'Выберите, что посмотреть.' },
      card('tv', '0,1,6,4', 'Телевидение', '#102332', 'content:' + base + '/msx/tv.json',
        { image: base + '/msx/art/tv.svg', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Прямой эфир · Каналы', focus: true }),
      card('filmix', '6,1,6,4', 'Filmix', '#211A30', filmixAction || 'info:Filmix пока не подключён',
        { image: base + '/msx/art/filmix.svg', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Фильмы · Сериалы' })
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
export function channelPage(channels, headline = 'Телевидение') {
  return { type: 'pages', headline: safeText(headline), cache: false, extension: channels.length + ' каналов',
    template: { type: 'default', layout: '0,0,3,2', color: 'msx-glass', icon: 'live-tv', iconSize: 'small', round: true },
    items: channels.map((c, i) => ({ id: 'channel-' + i, title: safeText(c.name), titleFooter: safeText(c.group),
      playerLabel: safeText(c.name), action: 'video:' + c.url })) };
}
export function catalog(channels, profile) {
  const groups = new Map();
  for (const c of channels) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  return { type: 'pages', headline: 'Телевидение · ' + safeText(profile), cache: false,
    template: { type: 'default', layout: '0,0,4,2', color: 'msx-glass', round: true },
    items: [...groups].sort(([a], [b]) => a.localeCompare(b, 'ru')).map(([group, entries], i) =>
      ({ id: 'group-' + i, title: safeText(group), titleFooter: entries.length + ' каналов',
        action: 'content:data', data: channelPage(entries, group) })) };
}
function accessPage(base, enabled) {
  return { type: 'pages', headline: 'Телевидение', cache: false, pages: [{ items: [
    card('setup', '2,1,8,4', enabled ? 'Войти в семейный профиль' : 'IPTV пока не подключён', '#102332',
      enabled ? 'execute:code:' + base + '/msx/access' : 'info:Настройте профиль на сервере',
      { icon: 'lock', iconSize: 'large', focus: true, ...(enabled ? { data: { headline: 'Код доступа IPTV', placeholder: '12 цифр', secret: true, clear: true } } : {}) })
  ] }] };
}
const digest = s => createHash('sha256').update(s).digest();
const actionResponse = (action, data) => action.startsWith('error:') ? { response: { status: 400, message: action.slice(6), data: null } } : { response: { status: 200, data: { action, ...(data ? { data } : {}) } } };
export function parseFilmixAction(value) {
  if (!value) return null;
  const match = /^(menu|content|link):(https:\/\/[^\s{}|]+)$/.exec(value);
  if (!match) throw new Error('FILMIX_ACTION must be a verified menu/content/link HTTPS action');
  const url = new URL(match[2]);
  if (url.username || url.password) throw new Error('FILMIX_ACTION must not include credentials');
  return match[1] + ':' + url.href;
}
async function readCode(req) {
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Error('Request too large');
    parts.push(chunk);
  }
  const raw = Buffer.concat(parts).toString('utf8');
  try { return JSON.parse(raw)?.code; } catch { return new URLSearchParams(raw).get('code'); }
}

export function createServer(env = process.env) {
  const base = new URL(env.PUBLIC_BASE_URL || 'http://127.0.0.1:' + (env.PORT || 8080));
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.username || base.password || base.search || base.hash)
    throw new Error('PUBLIC_BASE_URL must be an HTTP(S) origin');
  const filmix = parseFilmixAction(env.FILMIX_ACTION || (env.FILMIX_URL ? 'link:' + env.FILMIX_URL : null));
  if (env.TV_PLAYLIST_FILE) throw new Error('Private playlists require TV_PROFILES_FILE; legacy public catalog disabled');
  if (env.TV_PROFILES_FILE && base.protocol !== 'https:') throw new Error('Private profiles require HTTPS');
  let windowStarted = 0, attempts = 0;
  const server = http.createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': env.MSX_ORIGIN || 'https://msx.benzac.de' };
    const send = (status, data) => {
      res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/msx/access' && req.method === 'POST') {
        if (!env.TV_PROFILES_FILE) return send(200, actionResponse('error:IPTV пока не подключён'));
        const now = Date.now();
        if (now - windowStarted >= 60000) { windowStarted = now; attempts = 0; }
        if (++attempts > 12) return send(200, actionResponse('error:Слишком много попыток. Повторите позже.'));
        const code = await readCode(req);
        if (typeof code !== 'string' || !/^[0-9]{12}$/.test(code)) return send(200, actionResponse('error:Неверный код'));
        const profiles = JSON.parse(await readFile(env.TV_PROFILES_FILE, 'utf8'));
        const profile = Array.isArray(profiles) && profiles.find(p => typeof p.code === 'string' && /^[0-9]{12}$/.test(p.code) && timingSafeEqual(digest(p.code), digest(code)));
        if (!profile) return send(200, actionResponse('error:Неверный код'));
        const channels = parseM3u(await readFile(profile.playlist, 'utf8')).filter(c => new URL(c.url).origin === base.origin).slice(0, 5000);
        if (!channels.length) return send(200, actionResponse('error:Нет доступных каналов'));
        return send(200, actionResponse('content:data', catalog(channels, String(profile.name || 'Семья'))));
      }
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const match = /^\/msx\/art\/(background|tv|filmix)\.svg$/.exec(path);
      if (match) {
        res.writeHead(200, { ...headers, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600', 'Content-Security-Policy': "default-src 'none'" });
        return res.end(artwork(match[1]));
      }
      switch (path) {
        case '/health': return send(200, { ok: true, version: VERSION });
        case '/msx/start.json': return send(200, { name: 'HeySmart TV', version: VERSION, parameter: 'content:' + base.origin + '/msx/home.json' });
        case '/msx/home.json': return send(200, home(base.origin, filmix));
        case '/msx/tv.json': return send(200, accessPage(base.origin, Boolean(env.TV_PROFILES_FILE)));
        default: return send(404, { error: 'Not found' });
      }
    } catch {
      if (!res.headersSent && !res.destroyed) return send(503, { error: 'Content temporarily unavailable' });
    }
  });
  server.requestTimeout = 15000;
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1');
}
