import http from 'node:http';
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';

const VERSION = '0.4.0';
const SESSION_AGE = 180 * 24 * 60 * 60;
const COOKIE = '__Secure-heysmart_tv';
const art = {
  background: '<rect width="960" height="540" fill="#0b1019"/>',
  tv: '<rect width="960" height="540" fill="#102332"/><ellipse cx="780" cy="100" rx="480" ry="390" fill="url(#glow)"/><g fill="none" stroke="#91e6f0" stroke-width="7" opacity=".8"><rect x="535" y="103" width="300" height="183" rx="24"/><path d="M600 321h170M685 286v35"/><path d="M650 154l90 41-90 45z" fill="#91e6f0" stroke="none"/></g>',
  filmix: '<rect width="960" height="540" fill="#211a30"/><ellipse cx="770" cy="100" rx="500" ry="400" fill="url(#glow)"/><g transform="translate(568 94) rotate(-10 135 100)" stroke="#e8c5ff" stroke-width="6" fill="none" opacity=".85"><rect x="0" y="65" width="274" height="175" rx="18"/><path d="M0 65V17h274v48M44 17l33 48m44-48 33 48m44-48 33 48"/><path d="M113 113l66 39-66 39z" fill="#e8c5ff" stroke="none"/></g>'
};
function artwork(name) {
  const color = name === 'filmix' ? '#533a69' : '#204654';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><radialGradient id="glow"><stop stop-color="' + color + '"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></radialGradient></defs>' + art[name] + '</svg>';
}
const card = (id, layout, title, color, action, extra = {}) =>
  ({ id, type: 'default', layout, title, round: true, color, action, ...extra });

export function home(base, filmixAction) {
  return { type: 'pages', headline: 'HeySmart TV', extension: 'МЕДИА • ДОМА',
    background: base + '/msx/art/background.svg?v=3', transparent: false, cache: false,
    pages: [{ items: [
      { id: 'intro', type: 'space', layout: '0,0,12,1', headline: 'Что смотрим сегодня?', text: 'Прямой эфир и кино' },
      card('tv', '0,1,6,4', 'Телевидение', '#102332', 'content:user:' + base + '/msx/tv.json',
        { image: base + '/msx/art/tv.svg?v=3', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Прямой эфир · Каналы', focus: true }),
      card('filmix', '6,1,6,4', 'Filmix', '#211A30', filmixAction || 'info:Filmix пока не подключён',
        { image: base + '/msx/art/filmix.svg?v=3', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Фильмы · Сериалы' })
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
      const tvgId = line.match(/tvg-id="([^"]*)"/i)?.[1];
      if (tvgId) pending.tvgId = tvgId;
      const logo = line.match(/tvg-logo="([^"]*)"/i)?.[1];
      if (logo) {
        try {
          const u = new URL(logo);
          if (u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && !/[{}|]/.test(logo)) pending.logo = u.href;
        } catch { /* logos are optional */ }
      }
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
const dark = base => base ? { background: base + '/msx/art/background.svg?v=3', transparent: false } : {};
const groupColors = ['#193847','#302840','#26392e','#403127','#283349','#393044'];
const groupPriority = ['кино','познавательные','новости','развлекательные','спорт','детские','музыка'];
const groupRank = name => { const i = groupPriority.indexOf(name.toLowerCase()); return i < 0 ? (/взросл|adult|18\+/i.test(name) ? 100 : 50) : i; };
export function channelId(c) {
  return createHash('sha256').update(JSON.stringify([c.tvgId || '',c.name,c.group,new URL(c.url).pathname.split('/').pop()])).digest('hex').slice(0,32);
}
const emptyState = () => ({favorites: [], recent: []});
function safeState(raw) {
  const clean = a => Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x)))].slice(0,100) : [];
  return { favorites: clean(raw?.favorites), recent: clean(raw?.recent).slice(0,30) };
}
export function currentProgram(guide, id, now = Date.now()) {
  if (!id || !guide || !Object.hasOwn(guide,id) || !Array.isArray(guide[id])) return null;
  return guide[id].find(p => p && typeof p.title === 'string' && Number.isFinite(p.start) && Number.isFinite(p.stop) && p.start <= now && now < p.stop) || null;
}
export function channelPage(channels, headline = 'Телевидение', base, extras) {
  return { type: 'list', headline: safeText(headline), cache: false, extension: channels.length + ' каналов', ...dark(base),
    template: { type: 'default', layout: '0,0,6,1', color: '#172330', round: true },
    items: channels.length ? channels.map((c, i) => {
      const id = channelId(c);
      const programme = currentProgram(extras?.guide, c.tvgId);
      const starred = extras?.state.favorites.includes(id);
      return { id: 'channel-' + i, headline: (starred ? '★ ' : '') + safeText(c.name),
        text: programme ? safeText(programme.title) : String(i + 1).padStart(3,'0') + '  ·  LIVE',
        ...(c.logo ? { image: c.logo, imageWidth: 1.25, imageFiller: 'fit', imageOverlay: 0, wrapperColor: '#101820' } : {}),
        playerLabel: safeText(c.name), action: 'video:' + c.url,
        ...(extras && base ? { options: { items: [
          {type:'button',layout:'0,0,12,1',label:starred?'Убрать из избранного':'В избранное',action:'execute:user:' + base + '/msx/favorite/' + id},
          {type:'button',layout:'0,1,12,1',label:'Смотреть и запомнить',action:'execute:user:' + base + '/msx/remember/' + id}
        ] } } : {})
      };
    }) : [{id:'empty',headline:'Пока здесь пусто',text:'Добавьте канал через меню',type:'space'}] };
}
export function catalog(channels, profile, base, logout = false, extras) {
  const groups = new Map();
  for (const c of channels) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  const items = [...groups].sort(([a], [b]) => groupRank(a) - groupRank(b) || a.localeCompare(b, 'ru')).map(([group, entries], i) =>
      ({ id: 'group-' + i, headline: safeText(group), text: entries.length + ' каналов', color: groupColors[i % groupColors.length],
        action: 'content:data', data: channelPage(entries, group, base, extras) }));
  if (extras && base) {
    const byId = new Map(channels.map(c => [channelId(c), c]));
    const select = ids => ids.map(id=>byId.get(id)).filter(Boolean);
    for (const [id, name, ids, color] of [['recent','Последние',extras.state.recent,'#233849'],['favorites','Избранное',extras.state.favorites,'#4a3826']].reverse()) {
      const selected = select(ids);
      items.unshift({id,headline:name,text:selected.length+' каналов',color,action:'content:data',data:channelPage(selected,name,base,extras)});
    }
  }
  if (logout && base) items.push({ id: 'logout', headline: 'Сменить профиль', text: 'Выйти из текущего кабинета', color: '#272b32', action: 'execute:user:' + base + '/msx/logout' });
  return { type: 'list', headline: 'Телевидение · ' + safeText(profile), cache: false, extension: channels.length + ' каналов', ...dark(base),
    template: { type: 'default', layout: '0,0,4,2', round: true, enumerate: false },
    items };
}
function accessPage(base, enabled) {
  return { type: 'pages', headline: 'Телевидение', cache: false, ...dark(base), pages: [{ items: [
    card('setup', '2,1,8,4', enabled ? 'Войти в семейный профиль' : 'IPTV пока не подключён', '#102332',
      enabled ? 'execute:code:user:' + base + '/msx/access' : 'info:Настройте профиль на сервере',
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
  const sessionDir = env.TV_PROFILES_FILE ? env.TV_PROFILES_FILE + '.sessions' : null;
  const allowedOrigin = env.MSX_ORIGIN || 'https://msx.benzac.de';
  const hash = s => digest(s).toString('hex');
  const identity = p => hash(JSON.stringify([p.name, p.playlist, p.code]));
  const tokenFrom = req => {
    const match = (req.headers.cookie || '').match(/(?:^|;\s*)__Secure-heysmart_tv=([0-9a-f]{64})(?:;|$)/);
    return match?.[1] || null;
  };
  const cookie = (token, age) => COOKIE + '=' + token + '; Path=/msx/; Max-Age=' + age + '; HttpOnly; Secure; SameSite=None';
  const sessionPath = token => sessionDir + '/' + hash(token) + '.json';
  const profiles = async () => {
    const data = JSON.parse(await readFile(env.TV_PROFILES_FILE, 'utf8'));
    if (!Array.isArray(data)) return [];
    return data.filter(p => p && typeof p.code === 'string' && /^[0-9]{12}$/.test(p.code) && typeof p.playlist === 'string');
  };
  const getSession = async req => {
    const token = tokenFrom(req);
    if (!sessionDir || !token) return null;
    try {
      const entry = JSON.parse(await readFile(sessionPath(token), 'utf8'));
      if (entry.expires <= Date.now()) { await unlink(sessionPath(token)).catch(() => {}); return null; }
      return (await profiles()).find(p => identity(p) === entry.profile) || null;
    } catch { return null; }
  };
  const stateDir = env.TV_PROFILES_FILE ? env.TV_PROFILES_FILE + '.preferences' : null;
  const statePath = p => stateDir + '/' + hash(JSON.stringify([p.name,p.playlist])) + '.json';
  const readState = p => {
    try { return safeState(JSON.parse(readFileSync(statePath(p),'utf8'))); }
    catch (error) { if (error.code === 'ENOENT') return emptyState(); throw error; }
  };
  const saveState = (p,state) => {
    mkdirSync(stateDir,{recursive:true,mode:0o700});
    const path = statePath(p), tmp = path + '.' + randomBytes(8).toString('hex') + '.tmp';
    writeFileSync(tmp,JSON.stringify(safeState(state)),{mode:0o600,flag:'wx'});
    renameSync(tmp,path);
  };
  const loadChannels = async profile => parseM3u(await readFile(profile.playlist,'utf8')).filter(c => new URL(c.url).origin === base.origin).slice(0,5000);
  const loadCatalog = async profile => {
    const channels = await loadChannels(profile);
    let guide = {};
    if (typeof profile.epgIndex === 'string') {
      try { guide = JSON.parse(await readFile(profile.epgIndex,'utf8')) || {}; } catch { /* missing guide must not block TV */ }
    }
    return channels.length ? catalog(channels, String(profile.name || 'Семья'), base.origin, true, {state:readState(profile),guide}) : null;
  };
  let windowStarted = 0, attempts = 0;
  const server = http.createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Credentials': 'true', 'Vary': 'Origin' };
    const send = (status, data, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(data));
    };
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'POST' && path.startsWith('/msx/') && req.headers.origin && req.headers.origin !== allowedOrigin && req.headers.origin !== base.origin)
        return send(403, { error: 'Origin not allowed' });
      const mutation = /^\/msx\/(favorite|remember)\/([a-f0-9]{32})$/.exec(path);
      if (mutation && req.method === 'POST') {
        const profile = await getSession(req);
        if (!profile) return send(200,actionResponse('error:Сначала войдите в профиль IPTV'));
        const [, operation, id] = mutation;
        const channel = (await loadChannels(profile)).find(c => channelId(c) === id);
        if (!channel) return send(200,actionResponse('error:Канал недоступен'));
        const state = readState(profile);
        if (operation === 'favorite') {
          const exists = state.favorites.includes(id);
          state.favorites = exists ? state.favorites.filter(x=>x!==id) : [id,...state.favorites].slice(0,100);
          saveState(profile,state);
          return send(200,actionResponse(exists?'success:Удалено из избранного':'success:Добавлено в избранное'));
        }
        state.recent = [id,...state.recent.filter(x=>x!==id)].slice(0,30);
        saveState(profile,state);
        return send(200,actionResponse('video:' + channel.url));
      }
      if (path === '/msx/logout' && req.method === 'POST') {
        const token = tokenFrom(req);
        if (sessionDir && token) await unlink(sessionPath(token)).catch(() => {});
        return send(200, actionResponse('content:user:' + base.origin + '/msx/tv.json'), { 'Set-Cookie': cookie('', 0) });
      }
      if (path === '/msx/access' && req.method === 'POST') {
        if (!env.TV_PROFILES_FILE) return send(200, actionResponse('error:IPTV пока не подключён'));
        const now = Date.now();
        if (now - windowStarted >= 60000) { windowStarted = now; attempts = 0; }
        if (++attempts > 12) return send(200, actionResponse('error:Слишком много попыток. Повторите позже.'));
        const code = await readCode(req);
        if (typeof code !== 'string' || !/^[0-9]{12}$/.test(code)) return send(200, actionResponse('error:Неверный код'));
        const profile = (await profiles()).find(p => timingSafeEqual(digest(p.code), digest(code)));
        if (!profile) return send(200, actionResponse('error:Неверный код'));
        const data = await loadCatalog(profile);
        if (!data) return send(200, actionResponse('error:Нет доступных каналов'));
        await mkdir(sessionDir, { recursive: true, mode: 0o700 });
        const token = randomBytes(32).toString('hex');
        await writeFile(sessionPath(token), JSON.stringify({ profile: identity(profile), expires: now + SESSION_AGE * 1000 }), { mode: 0o600, flag: 'wx' });
        const old = tokenFrom(req);
        if (old) await unlink(sessionPath(old)).catch(() => {});
        return send(200, actionResponse('content:data', data), { 'Set-Cookie': cookie(token, SESSION_AGE) });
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
        case '/msx/tv.json': {
          const profile = await getSession(req);
          if (profile) {
            const data = await loadCatalog(profile);
            if (data) return send(200, data);
          }
          return send(200, accessPage(base.origin, Boolean(env.TV_PROFILES_FILE)));
        }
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
