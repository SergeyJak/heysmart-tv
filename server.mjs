import http from 'node:http';
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';

import { midnight as theme, backdrop, backgroundPng, playbackShadePng, heroArt, tone, genreArt } from './theme.mjs';

import { ADMIN_PATH, createAdmin } from './admin.mjs';

import { channelScrollPlugin } from './channel-scroll.mjs';

import { webTvHtml, webTvCss, webTvClientScript } from './web-tv.mjs';

import { createCinemaCatalog, cinemaAssets, cinemaCsp } from './cinema.mjs';

const VERSION = '0.9.2';
const RECENT_MAX = 5000;
const SEARCH_TTL = 10 * 60 * 1000;
const SEARCH_MAX = 128;
const SESSION_AGE = 180 * 24 * 60 * 60;
const COOKIE = '__Secure-heysmart_tv';
const art = {
  background: '<rect width="960" height="540" fill="#080b10"/>',
  row: '<rect width="960" height="540" fill="#19212b"/>',
  panel: '<rect width="960" height="540" fill="#101720"/>',
  tv: '<rect width="960" height="540" fill="#102332"/><ellipse cx="780" cy="100" rx="480" ry="390" fill="url(#glow)"/><g fill="none" stroke="#91e6f0" stroke-width="7" opacity=".8"><rect x="535" y="103" width="300" height="183" rx="24"/><path d="M600 321h170M685 286v35"/><path d="M650 154l90 41-90 45z" fill="#91e6f0" stroke="none"/></g>',
  filmix: '<rect width="960" height="540" fill="#211a30"/><ellipse cx="770" cy="100" rx="500" ry="400" fill="url(#glow)"/><g transform="translate(568 94) rotate(-10 135 100)" stroke="#e8c5ff" stroke-width="6" fill="none" opacity=".85"><rect x="0" y="65" width="274" height="175" rx="18"/><path d="M0 65V17h274v48M44 17l33 48m44-48 33 48m44-48 33 48"/><path d="M113 113l66 39-66 39z" fill="#e8c5ff" stroke="none"/></g>'
};
function artwork(name) {
  if (name === 'tv' || name === 'filmix') return heroArt(name);
  if (name.startsWith('category-')) return genreArt(Number(name.slice(-1)));
  const color = name === 'filmix' ? '#533a69' : '#204654';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><radialGradient id="glow"><stop stop-color="' + color + '"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></radialGradient></defs>' + art[name] + '</svg>';
}
const card = (id, layout, title, color, action, extra = {}) =>
  ({ id, type: 'default', layout, title, round: true, color, action, ...extra });

export function home(base, filmixAction, nativeFallback = false, cinema = false) {
  return { type: 'pages', headline: 'HeySmart TV', extension: 'Рига · ' + clock.format(Date.now()),
    ...browseScreen(base), cache: false,
    pages: [{ items: [
      card('tv', cinema ? '0,1,4,4' : '0,1,6,4', 'Телевидение', '#112A32', nativeFallback ? 'content:user:' + base + '/msx/tv.json' : 'link:' + base + '/msx/web-tv?from=msx',
        { image: base + '/msx/art/tv.svg?v=8', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Прямой эфир', focus: true }),
      card('filmix', cinema ? '4,1,4,4' : '6,1,6,4', 'Filmix', '#252039', filmixAction || 'info:Filmix пока не подключён',
        { image: base + '/msx/art/filmix.svg?v=8', imageFiller: 'cover', imageOverlay: 1, titleFooter: 'Фильмы и сериалы' }),
      ...(cinema ? [card('cinema', '8,1,4,4', 'Киноафиша', '#20304E', 'link:' + base + '/msx/cinema?from=msx',
        {icon:'movie',titleFooter:'Что посмотреть'})] : [])
    ] }] };
}

export function parseM3u(text) {
  const result = [];
  let pending = null;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const entry = /^#EXTINF:((?:[^",]|"[^"]*")*),(.*)$/.exec(line);
      pending = null;
      if (!entry) continue;
      const attrs = new Map();
      for (const [, key, value] of entry[1].matchAll(/\s+([\w-]+)\s*=\s*"([^"]*)"/g)) {
        attrs.set(key.toLowerCase(), value);
      }
      pending = { name: entry[2].trim(), group: attrs.get('group-title') || 'Другие' };
      const tvgId = attrs.get('tvg-id');
      if (tvgId) pending.tvgId = tvgId;
      const logo = attrs.get('tvg-logo');
      const number = attrs.get('tvg-chno');
      if (number && /^\d{1,6}$/.test(number)) pending.number = Number(number);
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
const safeDescription = value => typeof value === 'string' ? value.replace(/[{}]/g,'').replace(/\s+/g,' ').trim().slice(0,360) : '';
// MSX's quiet action stops playback without opening the native player controls.
const browseScreen = base => ({...backdrop(base), ready: {action: 'quiet'}});
const groupPriority = ['кино','познавательные','новости','развлекательные','спорт','детские','музыка'];
const groupRank = name => { const i = groupPriority.indexOf(name.toLowerCase()); return i < 0 ? (/взросл|adult|18\+/i.test(name) ? 100 : 50) : i; };
function hashId(parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32);
}
export function channelId(c) {
  return c.streamId ?? hashId([c.tvgId || '', c.name, c.group, new URL(c.url).pathname.split('/').pop()]);
}
function distinguishStreams(channels) {
  const variants = new Map();
  for (const channel of channels) {
    const legacy = channelId(channel);
    const path = new URL(channel.url).pathname;
    if (!variants.has(legacy)) variants.set(legacy, new Map());
    const paths = variants.get(legacy);
    if (!paths.has(path)) paths.set(path, new Set());
    paths.get(path).add(channel.url);
  }
  for (const channel of channels) {
    const legacy = channelId(channel);
    const path = new URL(channel.url).pathname;
    const paths = variants.get(legacy);
    // Keep every unambiguous identifier, including IDs issued before a sibling stream disappeared.
    const ids = [hashId([legacy, channel.url])];
    if (paths.get(path).size === 1) {
      ids.push(hashId([legacy, path]));
      if (paths.size === 1) ids.push(legacy);
    }
    channel.streamId = ids.at(-1);
    channel.aliases = ids;
  }
  return channels;
}
// Apply after stream IDs are assigned so existing favorites/history survive.
export function withPlaybackDevice(channel, device) {
  if (typeof device !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(device)) return channel;
  const url = new URL(channel.url);
  if (!/^\/[A-Za-z0-9_-]{12,128}\/channel\/[a-f0-9]{20}\/index\.m3u8$/.test(url.pathname)
      || url.searchParams.has('session')) return channel;
  url.searchParams.set('device', device);
  return {...channel, url:url.href};
}
const emptyState = () => ({favorites: [], recent: []});
function safeState(raw) {
  const clean = (a, max) => Array.isArray(a) ? [...new Set(a.filter(x => typeof x === 'string' && /^[a-f0-9]{32}$/.test(x)))].slice(0,max) : [];
  return { favorites: clean(raw?.favorites,100), recent: clean(raw?.recent,RECENT_MAX) };
}
const validProgramme = p => p && typeof p.title === 'string' && Number.isFinite(p.start) &&
  Number.isFinite(p.stop) && p.start >= -8.64e15 && p.stop <= 8.64e15 && p.start < p.stop;
export function currentProgram(guide, id, now = Date.now()) {
  if (!id || !guide || !Object.hasOwn(guide,id) || !Array.isArray(guide[id])) return null;
  const entries=guide[id];
  const first=entries.find(p => validProgramme(p) && p.start <= now && now < p.stop);
  if(!first || safeDescription(first.description))return first||null;
  // Only enrich from an identical programme, never borrow a different show's synopsis.
  const richer=entries.find(p=>validProgramme(p)&&p.start===first.start&&p.stop===first.stop&&p.title===first.title&&safeDescription(p.description));
  return richer||first;
}
const clock = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Riga'});
const channelForms = new Intl.PluralRules('ru');
function channelCount(count) {
  const form = {one:'канал', few:'канала', many:'каналов'};
  return count + ' ' + (form[channelForms.select(count)] || 'каналов');
}
function channelLogo(channel, guide) {
  if (channel.logo) return channel.logo;
  const items = channel.tvgId && guide && Object.hasOwn(guide,channel.tvgId) ? guide[channel.tvgId] : null;
  const icon = Array.isArray(items) ? items.find(p=>typeof p?.icon==='string')?.icon : null;
  if (!icon || /[{}|]/.test(icon)) return undefined;
  try {
    const u = new URL(icon);
    if (u.protocol==='https:' && !u.username && !u.password && !u.search && !u.hash) return u.href;
  } catch { /* malformed EPG icon */ }
}
export function guidePreview(channel, guide, now = Date.now()) {
  const programmes = channel.tvgId && guide && Object.hasOwn(guide,channel.tvgId) && Array.isArray(guide[channel.tvgId]) ? guide[channel.tvgId] : [];
  const entries = programmes.filter(p=>validProgramme(p) && p.stop>now).sort((a,b)=>a.start-b.start).slice(0,5);
  const current = entries.find(p=>p.start<=now && now<p.stop);
  const description = safeDescription(current?.description);
  const text = entries.length ? entries.map(p=>tone((p.start<=now?'В ЭФИРЕ  ':'ДАЛЕЕ  ')+clock.format(p.start)+' – '+clock.format(p.stop),p.start<=now?theme.accent:theme.muted)+'{br}'+safeText(p.title)+(p===current && description ? '{br}'+description : '')).join('{br}{br}') : 'Телепрограмма недоступна для этого канала.';
  return {headline:safeText(channel.name),text};
}
export function findChannels(channels, query) {
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return words.length ? channels.filter(c=>words.every(w=>normalize(c.name).includes(w))) : [];
}
function searchAction(base, grant) {
  return 'content:request:interaction:' + base + '/msx/search?grant=' + grant + '&input={INPUT}&offset={OFFSET}&limit={LIMIT}&credentials|search:2|ru|Поиск каналов|||Введите название канала|Название|36@https://msx.benzac.de/interaction/input.html';
}
const SEARCH_UI_PAGE = 3;
// Alphabetical rows fit the nine-column TV grid without splitting a QWERTY row.
const SEARCH_ROWS = {
  ru: ['АБВГДЕЁЖЗ', 'ИЙКЛМНОПР', 'СТУФХЦЧШЩ', 'ЪЫЬЭЮЯ'],
  en: ['ABCDEFGHI', 'JKLMNOPQR', 'STUVWXYZ'],
  num: ['123-', '456+', '789.', '0_']
};
const SEARCH_KEYS = Object.fromEntries(
  Object.entries(SEARCH_ROWS).map(([mode, rows]) => [mode, Array.from(rows.join(''))])
);
export const newSearchState = () => ({query:'',mode:'ru',offset:0,recent:[]});
export function applySearchKey(state, op) {
  if (op === 'language') state.mode = state.mode === 'ru' ? 'en' : state.mode === 'en' ? 'num' : 'ru';
  else if (op === 'clear') { state.query=''; state.offset=0; }
  else if (op === 'delete') { state.query=Array.from(state.query).slice(0,-1).join(''); state.offset=0; }
  else if (op === 'space') { if (state.query.length<60) state.query+=' '; state.offset=0; }
  else if (op === 'prev') state.offset=Math.max(0,state.offset-SEARCH_UI_PAGE);
  else if (op === 'next') state.offset=Math.min(5000,state.offset+SEARCH_UI_PAGE);
  else if (/^recent-[0-5]$/.test(op)) {
    const value=state.recent[Number(op.slice(-1))];
    if (typeof value==='string') { state.query=value; state.offset=0; }
  } else if (/^key-\d{1,2}$/.test(op)) {
    const key=SEARCH_KEYS[state.mode]?.[Number(op.slice(4))];
    if (!key) return false;
    if (state.query.length<60) { state.query+=key.toLowerCase(); state.offset=0; }
  } else return false;
  return true;
}
export function nativeSearchPage(base, channels, state, extras = {state:{favorites:[],recent:[]},guide:{}}) {
  const items = [];
  const keyAction = op => 'execute:user:' + base + '/msx/search/ui/key?op=' + op;
  const button = (id,layout,label,action,extra={}) => ({id,type:'default',layout,headline:label,alignment:'center',centration:'text',round:true,color:theme.key,enumerate:false,action,...extra});
  const label = (id,layout,headline,text) => ({id,type:'space',layout,headline,text,color:theme.panel,round:true});
  const query=state.query.trim();
  const matches=findChannels(channels,query);
  const resultCount=matches.length;
  const maxOffset=Math.max(0,Math.floor((resultCount-1)/SEARCH_UI_PAGE)*SEARCH_UI_PAGE);
  const offset=Math.min(state.offset,maxOffset);
  items.push({...label('search-field','0,0,9,1',query || 'Введите название канала',''),color:theme.accentSurface,centration:'text',truncation:'headline'});
  items.push({...label('search-count','9,0,7,1',query?channelCount(resultCount):'Результаты поиска',''),centration:'text'});
  const rows = SEARCH_ROWS[state.mode];
  let keyIndex = 0;
  rows.forEach((row, y) => {
    const width = state.mode === 'num' ? 2 : 1;
    const start = Math.floor((9 - row.length * width) / 2);
    Array.from(row).forEach((key, x) => {
      const id = 'key-' + keyIndex++;
      items.push(button(id, [start + x * width, y + 1, width, 1].join(','), key, keyAction(id)));
    });
  });
  const editRow = rows.length + 1;
  const utility = {color:theme.utility};
  items.push(button('language','0,'+editRow+',2,1',state.mode==='ru'?'RU':state.mode==='en'?'EN':'123',keyAction('language'),{color:theme.accentSurface}));
  items.push(button('space','2,'+editRow+',4,1','Пробел',keyAction('space'),utility));
  items.push(button('delete','6,'+editRow+',3,1','Стереть',keyAction('delete'),utility));
  items.push(button('clear','0,'+(editRow+1)+',3,1','Очистить',keyAction('clear'),utility));
  items.push(button('legacy','3,'+(editRow+1)+',3,1','Другой ввод','execute:user:'+base+'/msx/search/start',utility));
  items.push(button('back','6,'+(editRow+1)+',3,1','Назад','back',utility));
  if (query) {
    matches.slice(offset,offset+SEARCH_UI_PAGE).forEach((c,i)=>{
      const id=channelId(c), starred=extras.state.favorites.includes(id), programme=currentProgram(extras.guide,c.tvgId);
      items.push({id:'result-'+i,type:'default',layout:'9,'+(1+2*i)+',7,2',round:true,color:theme.surface,
        headline:(starred?'★ ':'')+safeText(c.name),text:programme?tone(clock.format(programme.start),theme.accent)+'  '+safeText(programme.title):safeText(c.group),
        centration:'text',truncation:'headline|text',action:'execute:user:'+base+'/msx/search/ui/pick/'+id,
        options:{items:[{type:'button',id:'favorite',layout:'0,0,8,1',label:starred?'Убрать из избранного':'В избранное',action:'execute:user:'+base+'/msx/search/ui/favorite/'+id,key:'yellow'}]}});
    });
    if (!resultCount) items.push(label('empty-results','9,1,7,3','Ничего не найдено','Попробуйте другое написание или часть названия.'));
  } else {
    if (state.recent.length) {
      items.push(({...label('recent-title','9,1,7,1','Недавние запросы',''),centration:'text'}));
      state.recent.slice(0,5).forEach((value,i)=>items.push(button('recent-'+i,'9,'+(2+i)+',7,1',safeText(value),keyAction('recent-'+i),{alignment:'left',truncation:'headline'})));
    } else {
      items.push(label('search-help','9,1,7,3','Найдите любимый канал','Начните вводить название. Результаты появятся здесь.'));
    }
  }
  if (query && resultCount>SEARCH_UI_PAGE) {
    items.push(button('prev','9,7,2,1','Назад',keyAction('prev'),{enable:offset>0}));
    items.push(({...label('page-count','11,7,3,1',String(Math.floor(offset/SEARCH_UI_PAGE)+1)+' / '+Math.ceil(resultCount/SEARCH_UI_PAGE),''),centration:'text',alignment:'center'}));
    items.push(button('next','14,7,2,1','Далее',keyAction('next'),{enable:offset<maxOffset}));
  }
  return {type:'pages',flag:'heysmart-native-search',refocus:1,compress:true,cache:false,reuse:false,headline:'Поиск каналов',caption:'OK — выбрать · MENU — избранное',...browseScreen(base),pages:[{items}]};
}
// Suppress the native transport controls when MSX opens the live channel card.
const liveControls = Object.fromEntries(
  ['content', 'restart', 'prev', 'rewind', 'play_pause', 'forward', 'next', 'speed', 'eject']
    .map(button => ['button:' + button + ':display', false])
);

export function recentlyWatchedFirst(channels, recent = []) {
  const rank = new Map(recent.map((id, index) => [id, index]));
  return [...channels].sort((a,b) => (rank.get(channelId(a)) ?? Infinity) - (rank.get(channelId(b)) ?? Infinity));
}
const categoryId = group => hashId([group]);

function webChannel(c,extras,now) {
  const p=currentProgram(extras.guide,c.tvgId,now);
  const format=p=>({title:p.title,time:clock.format(p.start)+' – '+clock.format(p.stop),
    start:p.start,stop:p.stop,description:safeDescription(p.description)});
  const future=new Map();
  if(c.tvgId && Object.hasOwn(extras.guide,c.tvgId) && Array.isArray(extras.guide[c.tvgId])){
    for(const entry of extras.guide[c.tvgId].filter(p=>validProgramme(p)&&p.start>now).sort((a,b)=>a.start-b.start)){
      const key=JSON.stringify([entry.start,entry.stop,entry.title]);
      if(future.has(key)){
        if(!future.get(key).description && safeDescription(entry.description))future.set(key,format(entry));
      }else if(future.size<5)future.set(key,format(entry));
    }
  }
  return {id:channelId(c),name:c.name,number:c.number,logo:channelLogo(c,extras.guide),
    favorite:extras.state.favorites.includes(channelId(c)),guideUpdatedAt:now,guideAvailable:extras.guideAvailable,
    programme:p?{...format(p),progress:Math.max(0,Math.min(1,(now-p.start)/(p.stop-p.start)))}:null,next:[...future.values()]};
}

function channelPlayback(channel, base) {
  const playback = {action: 'video:' + channel.url, playerLabel: safeText(channel.name)};
  if (!base) return playback;
  const playerUrl = base + '/msx/player/' + channelId(channel);
  const channelsAction = 'player:content:user:' + playerUrl + '?view=channels';
  const programmeCard = 'player:content:user:' + playerUrl;
  // MSX can emit background before the Back action opens the list.
  const cancelBackgroundStop = 'delay:iptv-background:cancel';
  const keepPlaying = cancelBackgroundStop + '|trigger:background:none';
  const openChannels = '[' + keepPlaying + '|' + channelsAction + ']';
  return {
    ...playback,
    properties: {
      ...liveControls,
      // Samsung AVPlay: stretch the decoded frame to the full screen for every IPTV channel.
      'tizen:display:mode': 'PLAYER_DISPLAY_MODE_FULL_SCREEN',
      'trigger:load': '[' + cancelBackgroundStop + '|player:hide|trigger:background:delay:iptv-background:0.2:quiet]',
      // Back from player content returns to the foreground before the next action.
      'trigger:player': '[' + keepPlaying + '|trigger:foreground:shot:' + channelsAction + '|' + programmeCard + ']',
      'trigger:back': openChannels,
      'control:type': 'extended',
      'progress:display': false,
      'control:return': 'silent',
      'control:transparent': true,
      'control:action': openChannels
    }
  };
}

function channelPlaybackResponse(channel, base) {
  // Executed video responses have no related native content, even if launched from a list.
  const { action, ...player } = channelPlayback(channel, base);
  return actionResponse(action, player);
}

function livePanel(channel, programme, starred, playerUrl) {
  const name = safeText(channel.name);
  const airtime = programme
    ? '   ·   ' + clock.format(programme.start) + '–' + clock.format(programme.stop)
    : '';
  const status = tone('●  В эфире', theme.accent) + airtime;
  return {
    type: 'pages', cache: false, reuse: false, transparent: 2,
    underlay: {items: [{
      type: 'space', layout: '0,2,12,4', offset: '-0.75,0,1.5,0.6667',
      image: new URL('/msx/art/live-shade.png', playerUrl).href, imageFiller: 'cover', imageOverlay: 0
    }]},
    pages: [{items: [
      {id: 'programme', type: 'space', layout: '0,4,9,2', offset: '0,0.33,0,0',
        headline: '{str:#FFFFFF:' + (programme ? safeText(programme.title) : name) + '}',
        text: programme ? status + '{br}' + tone(name) + (safeDescription(programme.description) ? '{br}'+safeDescription(programme.description) : '') : status + '{br}' + tone('Нет данных телепрограммы'),
        truncation: 'headline|text', centration: 'text'},
      {id: 'favorite', type: 'default', layout: '9,5,3,1',
        round: true, color: starred ? theme.accentSurface : 'rgba(50,64,78,0.9)', centration: 'text', alignment: 'center',
        headline: starred ? '★ В избранном' : '☆ В избранное', focus: true, key: 'yellow',
        action: 'execute:user:' + playerUrl}
    ]}]
  };
}

function channelListReady(exitAction) {
  // Never load a web plugin into native playback/navigation.
  // MSX splits bracket actions on every literal pipe, including nested ones.
  // Register the complete exit action separately rather than nesting it.
  return {action:'data',data:{actions:[{action:'settings:animate:2'},{action:'trigger:foreground:shot:'+exitAction}]}};
}

export function channelPage(channels, headline = 'Телевидение', base, extras) {
  // One row per native template group avoids visible three-row page jumps.
  // Only exceed one row if required by the MSX 1024-group limit.
  const rowsPerGroup = Math.max(1, Math.ceil(channels.length / 1024));
  return { type: 'list', headline: safeText(headline), cache: false, reuse: false, preselect: false, preload: 'none', extension: channelCount(channels.length), ...backdrop(base, true),
    // The native player hides its content on Back. Continue to the catalog when the list closes.
    ...(base ? {ready: channelListReady('[player:stop|back]')} : {}),
    navigationSpan: 6, overlay: {items:[{id:'guide',type:'space',layout:'6,0,6,6',round:true,color:theme.panel,headline:channels[0] ? safeText(channels[0].name) : 'Телепрограмма',text:channels[0] ? guidePreview(channels[0],extras?.guide).text : 'Выберите канал'}]},
    template: { type: 'default', layout: '0,0,6,1', area:'0,0,6,' + rowsPerGroup, enumerate:false, centration:'text', color: theme.surface, round: true },
    items: channels.length ? channels.map((c, i) => {
      const id = channelId(c);
      const now = Date.now();
      const programme = currentProgram(extras?.guide, c.tvgId, now);
      const starred = extras?.state.favorites.includes(id);
      const preview = guidePreview(c, extras?.guide, now);
      const logo = channelLogo(c, extras?.guide);
      // Debounce expensive EPG redraws while the remote repeats; keep native focus responsive.
      const selection = {important:true, action: 'delay:channel-guide:0.35:update:content:overlay:guide', data: preview};
      return { id: 'channel-' + i, headline: (starred ? '★ ' : '') + (c.number ? c.number + ' · ' : '') + safeText(c.name),
        text: programme ? tone(clock.format(programme.start),theme.accent) + '  ' + safeText(programme.title) : safeText(c.group || 'Телепрограмма недоступна'),
        truncation:'headline|text',
        selection,
        ...(programme ? {progress:Math.max(0,Math.min(1,(now-programme.start)/(programme.stop-programme.start))),progressColor:theme.accent,progressBackColor:theme.track,live:{type:'schedule',from:programme.start,to:programme.stop,over:{text:'Обновите телепрограмму',progress:-1}}} : {progress:-1}),
        ...(logo ? { image: logo, imageWidth: 1.25, imageFiller: 'fit', imageOverlay: 0, wrapperColor: theme.panel } : {}),
        ...channelPlayback(c, base),
        ...(extras && base ? {action:'execute:user:' + base + '/msx/remember/' + id + '?from=list'} : {}),
        ...(extras && base ? { options: { items: [
          {type:'button',layout:'0,0,8,1',key:'yellow',label:starred?'Убрать из избранного':'В избранное',action:'execute:user:' + base + '/msx/favorite/' + id},
          {type:'button',layout:'0,1,8,1',label:'Смотреть напрямую',...channelPlayback(c,base)}
        ] } } : {})
      };
    }) : [{id:'empty',headline:'Пока здесь пусто',text:headline==='Избранное'?'Выберите канал и откройте его меню.':headline==='Последние'?'Выберите «Смотреть и запомнить» в меню канала.':'Каналы появятся после обновления списка.',type:'space'}] };
}
export function catalog(channels, profile, base, logout = false, extras) {
  const groups = new Map();
  for (const c of channels) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  const items = [...groups].sort(([a], [b]) => groupRank(a) - groupRank(b) || a.localeCompare(b, 'ru')).map(([group, entries], i) => {
    const rank = groupRank(group);
    return card('group-' + i, '0,0,4,2', safeText(group), theme.surface, base ? 'content:user:' + base + '/msx/category/' + categoryId(group) : 'content:data', {
      ...(base ? {image:base + '/msx/art/category-' + (rank < 7 ? rank : 7) + '.svg?v=2', imageFiller:'cover', imageOverlay:1, titleFooter:channelCount(entries.length)} : {headline:safeText(group), text:channelCount(entries.length)}),
      ...(!base ? {data:channelPage(recentlyWatchedFirst(entries, extras?.state.recent), group, base, extras)} : {})
    });
  });
  if (extras && base) {
    const byId = new Map(channels.map(c => [channelId(c), c]));
    const select = ids => ids.map(id=>byId.get(id)).filter(Boolean);
    for (const [id, name, ids, color] of [['favorites','Избранное',extras.state.favorites,theme.surface]]) {
      const selected = select(ids);
      items.unshift({id,headline:name,text:tone(channelCount(selected.length)),layout:'0,0,4,1',centration:'text',color,action:'content:data',data:channelPage(selected,name,base,extras)});
    }
  }
  if (extras && base) items.unshift({id:'search',headline:'Поиск каналов',text:tone('По названию канала'),layout:'0,0,4,1',centration:'text',color:theme.accentSurface,action:'[settings:rounded_style:1|content:user:' + base + '/msx/search/ui]'});
  if (logout && base) items.push({ id: 'logout', headline: 'Сменить профиль', layout:'0,0,4,1', centration:'text', color: theme.utility, action: 'execute:user:' + base + '/msx/logout' });
  return { type: 'list', headline: 'Телевидение · ' + safeText(profile), cache: false, extension: channelCount(channels.length), ...browseScreen(base),
    template: { type: 'default', layout: '0,0,4,2', round: true, enumerate: false },
    items };
}
function accessPage(base, enabled) {
  return { type: 'pages', headline: 'Телевидение', cache: false, ...browseScreen(base), pages: [{ items: [
    card('setup', '0,0,12,5', enabled ? 'Войти в семейный профиль' : 'IPTV пока не подключён', theme.surface,
      enabled ? 'execute:code:user:' + base + '/msx/access' : 'info:Настройте профиль на сервере',
      { image:base+'/msx/art/tv.svg?v=8',imageFiller:'cover',imageOverlay:1,titleFooter:enabled?'Введите 12-значный код доступа':'Настройте семейный профиль на сервере',focus:true, ...(enabled ? { data: { headline: 'Код доступа IPTV', placeholder: '12 цифр', secret: true, clear: true } } : {}) })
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
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > 4096) {
      req.resume();
      return undefined;
    }
    parts.push(chunk);
  }
  const raw = Buffer.concat(parts).toString('utf8');
  try { return JSON.parse(raw)?.code; } catch { return new URLSearchParams(raw).get('code'); }
}

export function createServer(env = process.env, {cinemaFetch} = {}) {
  const base = new URL(env.PUBLIC_BASE_URL || 'http://127.0.0.1:' + (env.PORT || 8080));
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.username || base.password || base.search || base.hash)
    throw new Error('PUBLIC_BASE_URL must be an HTTP(S) origin');
  const kinoLab = base.protocol === 'https:' && env.KINO_LAB_ENABLED === '1';
  const cinemaToken = (env.TMDB_READ_TOKEN || '').trim();
  const cinema = base.protocol === 'https:' && cinemaToken ? createCinemaCatalog(cinemaToken,cinemaFetch) : null;
  const filmix = parseFilmixAction(env.FILMIX_ACTION || (env.FILMIX_URL ? 'link:' + env.FILMIX_URL : null));
  if (env.TV_PLAYLIST_FILE) throw new Error('Private playlists require TV_PROFILES_FILE; legacy public catalog disabled');
  if (env.TV_PROFILES_FILE && base.protocol !== 'https:') throw new Error('Private profiles require HTTPS');
  const playerScript = webTvClientScript(env.TV_PLAYBACK_STARTUP_TIMEOUT_SECONDS);
  const sessionDir = env.TV_PROFILES_FILE ? env.TV_PROFILES_FILE + '.sessions' : null;
  const allowedOrigin = env.MSX_ORIGIN || 'https://msx.benzac.de';
  const hash = s => digest(s).toString('hex');
  const identity = p => hash(JSON.stringify([p.name, p.playlist, p.code]));
  const tokenFrom = req => {
    const match = (req.headers.cookie || '').match(/(?:^|;\s*)__Secure-heysmart_tv=([0-9a-f]{64})(?:;|$)/);
    return match?.[1] || null;
  };
  const cookie = (req, token, age) => {
    // Chromium 51–66, including webOS 4, rejects cookies with SameSite=None.
    const version = Number(/(?:^|\s)(?:Chrome|Chromium)\/(\d+)\./.exec(req.headers['user-agent'] || '')?.[1]);
    const sameSite = version >= 51 && version <= 66 ? '' : '; SameSite=None';
    return COOKIE + '=' + token + '; Path=/msx/; Max-Age=' + age + '; HttpOnly; Secure' + sameSite;
  };
  const sessionPath = token => sessionDir + '/' + hash(token) + '.json';
  const profiles = async () => {
    const data = JSON.parse(await readFile(env.TV_PROFILES_FILE, 'utf8'));
    if (!Array.isArray(data)) return [];
    const valid = data.filter(p => p && typeof p.code === 'string' && /^[0-9]{12}$/.test(p.code) && typeof p.playlist === 'string');
    const codes = new Set(), duplicates = new Set();
    for (const p of valid) {
      if (codes.has(p.code)) duplicates.add(p.code);
      codes.add(p.code);
    }
    return valid.filter(p => !duplicates.has(p.code));
  };
  const admin = createAdmin(env, base, profiles);
  const getSession = async req => getSessionToken(tokenFrom(req));
  const getSessionToken = async token => {
    if (!sessionDir || !token) return null;
    try {
      const entry = JSON.parse(await readFile(sessionPath(token), 'utf8'));
      if (!Number.isFinite(entry.expires) || entry.expires <= Date.now()) { await unlink(sessionPath(token)).catch(() => {}); return null; }
      return (await profiles()).find(p => identity(p) === entry.profile) || null;
    } catch { return null; }
  };
  const stateDir = env.TV_PROFILES_FILE ? env.TV_PROFILES_FILE + '.preferences' : null;
  const statePath = p => stateDir + '/' + hash(JSON.stringify([p.name,p.playlist])) + '.json';
  const readState = (p, channels, {strict = false} = {}) => {
    try {
      const raw = JSON.parse(readFileSync(statePath(p),'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
          ['favorites','recent'].some(key => Object.hasOwn(raw,key) && !Array.isArray(raw[key]))) {
        throw new TypeError('Invalid preferences format');
      }
      const state = safeState(raw);
      const canonical = new Map();
      for (const c of channels) for (const id of c.aliases) canonical.set(id, c.streamId);
      const resolve = ids => ids.map(id => canonical.get(id) ?? id);
      return safeState({favorites:resolve(state.favorites), recent:resolve(state.recent)});
    }
    catch (error) {
      if (strict && error.code !== 'ENOENT') throw error;
      return emptyState();
    }
  };
  const saveState = (p,state) => {
    mkdirSync(stateDir,{recursive:true,mode:0o700});
    const path = statePath(p), tmp = path + '.' + randomBytes(8).toString('hex') + '.tmp';
    const fd = openSync(tmp,'wx',0o600);
    try {
      try { writeFileSync(fd,JSON.stringify(safeState(state))); }
      finally { closeSync(fd); }
      renameSync(tmp,path);
    } catch (error) {
      try { unlinkSync(tmp); } catch { /* Preserve the write error. */ }
      throw error;
    }
  };
  const toggleFavorite = (profile, channels, id) => {
    const state = readState(profile, channels, {strict:true});
    const exists = state.favorites.includes(id);
    state.favorites = exists ? state.favorites.filter(value => value !== id) : [id, ...state.favorites].slice(0,100);
    saveState(profile, state);
    return !exists;
  };
  const rememberChannel = (profile, channels, id) => {
    try {
      const state = readState(profile, channels, {strict:true});
      state.recent = [id, ...state.recent.filter(value => value !== id)].slice(0, RECENT_MAX);
      saveState(profile, state);
    } catch { /* Preferences can be repaired independently of playback. */ }
  };
  const loadChannels = async profile => {
    const channels = distinguishStreams(parseM3u(await readFile(profile.playlist,'utf8')).filter(c => new URL(c.url).origin === base.origin).slice(0,5000));
    const next = new Map();
    for (const c of channels) { const n=(next.get(c.group)||0)+1; next.set(c.group,n); c.number ??= n; }
    return channels.map(c => withPlaybackDevice(c, profile.playbackDevice));
  };
  const loadExtras = async (profile, channels) => {
    let guide = {}, guideAvailable=true;
    if (typeof profile.epgIndex === 'string') {
      try {
        const data=JSON.parse(await readFile(profile.epgIndex,'utf8'));
        if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Invalid EPG index');
        guide=data;
      } catch { guideAvailable=false; /* Missing guide must not block TV. */ }
    }
    return {state:readState(profile, channels),guide,guideAvailable};
  };
  const loadCatalog = async (profile, channels) => {
    return catalog(channels,String(profile.name || 'Семья'),base.origin,true,await loadExtras(profile, channels));
  };
  const nativeSearches = new Map();
  const searchState = req => {
    const key=hash(tokenFrom(req));
    const now=Date.now();
    for (const [id,entry] of nativeSearches) if (entry.expires<=now) nativeSearches.delete(id);
    if (!nativeSearches.has(key)) {
      while(nativeSearches.size>=128) nativeSearches.delete(nativeSearches.keys().next().value);
      nativeSearches.set(key,{state:newSearchState(),expires:now+24*3600000});
    }
    const entry=nativeSearches.get(key);
    entry.expires=now+24*3600000;
    return entry.state;
  };
  const searchGrants = new Map();
  const issueSearch = token => {
    const now = Date.now();
    for (const [key,value] of searchGrants) if (value.expires <= now || value.token === token) searchGrants.delete(key);
    while (searchGrants.size >= SEARCH_MAX) searchGrants.delete(searchGrants.keys().next().value);
    const key = randomBytes(24).toString('hex');
    searchGrants.set(hash(key), {token,expires:now+SEARCH_TTL});
    return key;
  };
  const searchProfile = async key => {
    if (!/^[a-f0-9]{48}$/.test(key || '')) return null;
    const value = searchGrants.get(hash(key));
    if (!value || value.expires <= Date.now()) return null;
    return getSessionToken(value.token);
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
      const requestUrl = new URL(req.url, 'http://localhost');
      const path = requestUrl.pathname;
      if (path === ADMIN_PATH || path === ADMIN_PATH + 'code' || path === ADMIN_PATH.slice(0, -1)) {
        if (!admin) {
          res.writeHead(404, {'Cache-Control': 'no-store'});
          return res.end();
        }
        if (req.method === 'GET' && path === ADMIN_PATH.slice(0, -1)) {
          res.writeHead(308, {Location: ADMIN_PATH, 'Cache-Control': 'no-store'});
          return res.end();
        }
        if (path === ADMIN_PATH.slice(0, -1)) {
          res.writeHead(405, {Allow: 'GET', 'Cache-Control': 'no-store'});
          return res.end();
        }
        return await admin(req, res, path);
      }
      if (['POST','OPTIONS'].includes(req.method) && path.startsWith('/msx/') && req.headers.origin && req.headers.origin !== allowedOrigin && req.headers.origin !== base.origin)
        return send(403, { error: 'Origin not allowed' });
      if (req.method === 'OPTIONS' && path.startsWith('/msx/')) {
        res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' });
        return res.end();
      }
      if (path === '/msx/cinema/catalog' || cinemaAssets.has(path)) {
        if (!cinema) return send(404,{error:'Not found'});
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(405,{error:'Method not allowed'},{Allow:'GET, HEAD'});
        if (path === '/msx/cinema/catalog') {
          if (req.method === 'HEAD') return send(200,null);
          const data = await cinema();
          return data ? send(200,data) : send(503,{error:'Catalog unavailable'},{'Retry-After':'300'});
        }
        const [name,type] = cinemaAssets.get(path);
        const body = await readFile(new URL('./cinema/' + name, import.meta.url));
        res.writeHead(200, {...headers,'Content-Type': type + '; charset=utf-8',
          'Content-Security-Policy':cinemaCsp,'Referrer-Policy':'no-referrer'});
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (path === '/msx/kino-lab') {
        if (!kinoLab) return send(404, {error:'Not found'});
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(405,{error:'Method not allowed'},{Allow:'GET, HEAD'});
        // Only a fixed public test document; no profile/session access, no media proxy.
        const html = await readFile(new URL('./experiments/kinopoisk/player.html', import.meta.url), 'utf8');
        const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
        if (!inlineScript) return send(503,{error:'Lab unavailable'});
        const scriptHash = createHash('sha256').update(inlineScript.replace(/\r\n/g,'\n')).digest('base64');
        res.writeHead(200, {
          'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
          // Restrict the pinned demo library and media/license origins; do not allow
          // connections to the launcher, private endpoints, frames, workers or forms.
          'Content-Security-Policy': "default-src 'none'; script-src 'sha256-" + scriptHash + "' https://ajax.googleapis.com/ajax/libs/shaka-player/4.12.18/shaka-player.compiled.js; style-src 'unsafe-inline'; connect-src https://storage.googleapis.com https://cwip-shaka-proxy.appspot.com; media-src https://storage.googleapis.com blob:; worker-src 'none'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-same-origin",
          'Permissions-Policy':'encrypted-media=(self), camera=(), microphone=(), geolocation=()'
        });
        return res.end(req.method === 'HEAD' ? undefined : html);
      }
      if (path === '/msx/web-tv' || path === '/msx/web-tv/style.css' || path === '/msx/web-tv/client.js') {
        if (req.method !== 'GET') return send(405,{error:'Method not allowed'});
        const html = path === '/msx/web-tv';
        const css = path.endsWith('.css');
        res.writeHead(200,{'Content-Type':html?'text/html; charset=utf-8':css?'text/css; charset=utf-8':'application/javascript; charset=utf-8',
          'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
        return res.end(html?webTvHtml:css?webTvCss:playerScript);
      }
      const webInfo = /^\/msx\/web-tv\/(info|favorite)\/([a-f0-9]{32})$/.exec(path);
      if (webInfo) {
        const [, operation, id] = webInfo;
        if (req.method !== (operation === 'info' ? 'GET' : 'POST')) return send(405,{error:'Method not allowed'});
        if (req.headers.origin && req.headers.origin !== base.origin) return send(403,{error:'Origin not allowed'});
        const profile=await getSession(req);
        if (!profile) return send(401,{error:'Login required'});
        const channels=await loadChannels(profile);
        const channel=channels.find(c=>c.streamId===id);
        if (!channel) return send(404,{error:'Channel not found'});
        const sameOrigin={'Access-Control-Allow-Origin':base.origin};
        if(operation==='favorite') return send(200,{favorite:toggleFavorite(profile,channels,id)},sameOrigin);
        const extras=await loadExtras(profile,channels);
        return send(200,webChannel(channel,extras,Date.now()),sameOrigin);
      }
      const webPlay = /^\/msx\/web-tv\/play\/([a-f0-9]{32})$/.exec(path);
      if (webPlay) {
        if (req.method !== 'POST') return send(405,{error:'Method not allowed'});
        // This standalone same-origin browser API is not a cross-origin MSX action.
        if (req.headers.origin && req.headers.origin !== base.origin) return send(403,{error:'Origin not allowed'});
        const profile=await getSession(req);
        if (!profile) return send(401,{error:'Login required'});
        const channels=await loadChannels(profile);
        const channel=channels.find(c=>c.streamId===webPlay[1]);
        if (!channel) return send(404,{error:'Channel not found'});
        rememberChannel(profile, channels, channel.streamId);
        return send(200,{url:channel.url},{'Access-Control-Allow-Origin':base.origin});
      }
      if (path === '/msx/web-tv/catalog') {
        if (req.method !== 'GET') return send(405,{error:'Method not allowed'});
        if (req.headers.origin && req.headers.origin !== base.origin) return send(403,{error:'Origin not allowed'});
        const profile=await getSession(req);
        if (!profile) return send(401,{error:'Login required'});
        const channels=await loadChannels(profile), extras=await loadExtras(profile,channels);
        const now=Date.now(), groups=new Map();
        for (const c of recentlyWatchedFirst(channels,extras.state.recent)) {
          if (!groups.has(c.group)) groups.set(c.group,[]);
          groups.get(c.group).push(webChannel(c,extras,now));
        }
        const categories=[...groups].sort(([a],[b])=>groupRank(a)-groupRank(b)||a.localeCompare(b,'ru')).map(([name,channels])=>({name,channels,art:'/msx/art/category-'+Math.min(7,groupRank(name))+'.svg?v=2'}));
        const byId=new Map(categories.flatMap(group=>group.channels.map(c=>[c.id,c])));
        const favorites=extras.state.favorites.map(id=>byId.get(id)).filter(Boolean);
        return send(200,{guideUpdatedAt:now,guideAvailable:extras.guideAvailable,recent:extras.state.recent,groups:[{id:'favorites',name:'Избранное',channels:favorites,art:'/msx/art/category-7.svg?v=2'},...categories]},{'Access-Control-Allow-Origin':base.origin});
      }
      if (path === '/msx/search/ui/key' && req.method === 'POST') {
        const profile=await getSession(req);
        if (!profile) return send(200,actionResponse('error:Откройте IPTV заново'));
        const state=searchState(req), op=requestUrl.searchParams.get('op') || '';
        if (!applySearchKey(state,op)) return send(200,actionResponse('error:Неизвестная клавиша'));
        if (op==='next') {
          const total=findChannels(await loadChannels(profile),state.query).length;
          state.offset=Math.min(state.offset,Math.max(0,Math.floor((total-1)/SEARCH_UI_PAGE)*SEARCH_UI_PAGE));
        }
        return send(200,actionResponse('reload:content'));
      }
      const player = /^\/msx\/player\/([a-f0-9]{32})$/.exec(path);
      if (player && (req.method === 'GET' || req.method === 'POST')) {
        const profile = await getSession(req);
        if (!profile) {
          if (req.method === 'POST') return send(200, actionResponse('error:Откройте IPTV заново'));
          return send(401, {error:'Откройте IPTV заново'});
        }
        const channels = await loadChannels(profile);
        const channel = channels.find(c => c.aliases.includes(player[1]));
        if (!channel) {
          if (req.method === 'POST') return send(200, actionResponse('error:Канал недоступен'));
          return send(404, {error:'Канал недоступен'});
        }
        const id = channelId(channel);
        if (req.method === 'POST') {
          toggleFavorite(profile, channels, id);
          return send(200, actionResponse('reload:content'));
        }
        const {guide, state} = await loadExtras(profile, channels);
        if (requestUrl.searchParams.get('view') === 'channels') {
          const entries = recentlyWatchedFirst(channels.filter(entry => entry.group === channel.group), state.recent);
          const list = channelPage(entries, channel.group, base.origin, {guide, state});
          list.items[entries.indexOf(channel)].focus = true;
          // Shortcuts can start outside the catalog, so open the categories explicitly.
          list.ready = channelListReady('[player:stop|back|content:user:' + base.origin + '/msx/tv.json]');
          return send(200, list);
        }
        const programme = currentProgram(guide, channel.tvgId);
        return send(200, livePanel(channel, programme, state.favorites.includes(id),
          base.origin + '/msx/player/' + id));
      }
      const searchChoice=/^\/msx\/search\/ui\/(pick|favorite)\/([a-f0-9]{32})$/.exec(path);
      if (searchChoice && req.method==='POST') {
        const profile=await getSession(req);
        if (!profile) return send(200,actionResponse('error:Откройте IPTV заново'));
        const channels=await loadChannels(profile);
        const channel=channels.find(c=>c.aliases.includes(searchChoice[2]));
        if (!channel) return send(200,actionResponse('error:Канал недоступен'));
        const id=channelId(channel);
        if (searchChoice[1]==='favorite') {
          toggleFavorite(profile, channels, id);
          return send(200,actionResponse('reload:content'));
        }
        const state=searchState(req), query=state.query.trim();
        if (query) state.recent=[query,...state.recent.filter(x=>x!==query)].slice(0,5);
        rememberChannel(profile, channels, id);
        return send(200,channelPlaybackResponse(channel, base.origin));
      }
      if (path === '/msx/search/start' && req.method === 'POST') {
        const profile = await getSession(req);
        if (!profile) return send(200,actionResponse('error:Откройте IPTV заново'));
        return send(200,actionResponse(searchAction(base.origin,issueSearch(tokenFrom(req)))));
      }
      const mutation = /^\/msx\/(favorite|remember|watched)\/([a-f0-9]{32})$/.exec(path);
      if (mutation && req.method === 'POST') {
        const profile = await getSession(req);
        if (!profile) return send(200,actionResponse('error:Сначала войдите в профиль IPTV'));
        const [, operation, requestedId] = mutation;
        const channels = await loadChannels(profile);
        const channel = channels.find(c => c.aliases.includes(requestedId));
        if (!channel) return send(200,actionResponse('error:Канал недоступен'));
        const id = channel.streamId;
        if (operation === 'favorite') {
          const added = toggleFavorite(profile, channels, id);
          return send(200,actionResponse(added?'success:Добавлено в избранное':'success:Удалено из избранного'));
        }
        rememberChannel(profile, channels, id);
        return send(200,operation === 'watched' ? actionResponse('quiet') : channelPlaybackResponse(channel, base.origin));
      }
      if (path === '/msx/logout' && req.method === 'POST') {
        const token = tokenFrom(req);
        if (token) nativeSearches.delete(hash(token));
        if (sessionDir && token) await unlink(sessionPath(token)).catch(error => { if (error.code !== 'ENOENT') throw error; });
        return send(200, actionResponse('content:user:' + base.origin + '/msx/tv.json'), { 'Set-Cookie': cookie(req, '', 0) });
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
        const channels = await loadChannels(profile);
        if (!channels.length) return send(200, actionResponse('error:Нет доступных каналов'));
        const data = await loadCatalog(profile, channels);
        await mkdir(sessionDir, { recursive: true, mode: 0o700 });
        const token = randomBytes(32).toString('hex');
        await writeFile(sessionPath(token), JSON.stringify({ profile: identity(profile), expires: now + SESSION_AGE * 1000 }), { mode: 0o600, flag: 'wx' });
        const old = tokenFrom(req);
        if (old) await unlink(sessionPath(old)).catch(() => {});
        return send(200, actionResponse('content:data', data), { 'Set-Cookie': cookie(req, token, SESSION_AGE) });
      }
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
      const category = /^\/msx\/category\/([a-f0-9]{32})$/.exec(path);
      if (category) {
        const profile = await getSession(req);
        if (!profile) return send(401,{error:'Откройте IPTV заново'});
        const channels = await loadChannels(profile);
        const entries = channels.filter(c => categoryId(c.group) === category[1]);
        if (!entries.length) return send(404,{error:'Категория недоступна'});
        const extras = await loadExtras(profile,channels);
        return send(200,channelPage(recentlyWatchedFirst(entries,extras.state.recent),entries[0].group,base.origin,extras));
      }
      if (path === '/msx/channel-scroll.html') {
        let origin;
        try { origin = new URL(allowedOrigin).origin; } catch { return send(404, {error: 'MSX origin unavailable'}); }
        if (!origin.startsWith('https://') && !origin.startsWith('http://')) return send(404, {error: 'MSX origin unavailable'});
        const plugin = channelScrollPlugin(origin);
        const scriptHash = createHash('sha256').update(plugin.script).digest('base64');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; script-src 'sha256-" + scriptHash + "'; frame-ancestors " + origin
        });
        return res.end(plugin.html);
      }
      if (path === '/msx/art/live-shade.png') {
        res.writeHead(200, {...headers, 'Content-Type':'image/png', 'Cache-Control':'public, max-age=86400'});
        return res.end(playbackShadePng);
      }
      if (path === '/msx/art/search-bg.png' || path === '/msx/art/midnight.png') {
        res.writeHead(200,{...headers,'Content-Type':'image/png','Cache-Control':'public, max-age=86400'});
        return res.end(backgroundPng);
      }
      const match = /^\/msx\/art\/(background|row|panel|tv|filmix|category-[0-7])\.svg$/.exec(path);
      if (match) {
        res.writeHead(200, { ...headers, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600', 'Content-Security-Policy': "default-src 'none'" });
        return res.end(artwork(match[1]));
      }
      switch (path) {
        case '/health': return send(200, { ok: true, version: VERSION });
        case '/msx/start.json': return send(200, { name: 'HeySmart TV', version: VERSION, parameter: 'content:' + base.origin + '/msx/home.json' });
        case '/msx/home.json': return send(200,home(base.origin,filmix,env.TV_NATIVE_FALLBACK === '1',Boolean(cinema)));
        case '/msx/search/ui': {
          const profile=await getSession(req);
          if (!profile) return send(200,accessPage(base.origin,Boolean(env.TV_PROFILES_FILE)));
          const channels=await loadChannels(profile);
          return send(200,nativeSearchPage(base.origin,channels,searchState(req),await loadExtras(profile,channels)));
        }
        case '/msx/search': {
          const nativeProfile = await getSession(req);
          const grant = requestUrl.searchParams.get('grant');
          const profile = grant ? await searchProfile(grant) : nativeProfile;
          const nativeAuthorized = nativeProfile && profile && identity(nativeProfile) === identity(profile);
          const template={type:'default',layout:'0,0,6,1',decompress:true,round:true,centration:'text',enumerate:Boolean(nativeAuthorized),color:theme.surface};
          if (!profile) return send(200,{headline:'Поиск каналов',hint:'Откройте поиск заново из меню IPTV',template,items:[]});
          const query=(requestUrl.searchParams.get('input')||'').slice(0,100);
          const offset=Math.max(0,Math.min(5000,Number.parseInt(requestUrl.searchParams.get('offset')||'0',10)||0));
          const limit=Math.max(1,Math.min(36,Number.parseInt(requestUrl.searchParams.get('limit')||'36',10)||36));
          const channels = await loadChannels(profile);
          const matches=findChannels(channels,query);
          const batch = matches.slice(offset,offset+limit);
          const items = batch.length ? channelPage(batch,'Поиск каналов',base.origin,await loadExtras(profile, channels))
            .items.map(({selection,...item}, i) => ({...item, id:'channel-' + (offset+i),
              ...(nativeAuthorized ? {} : {image:undefined,imageWidth:undefined,imageFiller:undefined,imageOverlay:undefined,options:undefined,action:'execute:user:' + base.origin + '/msx/remember/' + channelId(batch[i])})})) : [];
          return send(200,{headline:'Поиск каналов',hint:'Найдено: '+matches.length,template,items},{'Referrer-Policy':'no-referrer'});
        }
        case '/msx/tv.json': {
          const profile = await getSession(req);
          if (profile) return send(200, await loadCatalog(profile, await loadChannels(profile)));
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
