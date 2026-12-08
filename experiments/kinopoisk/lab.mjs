// Isolated Kinopoisk / MSX feasibility probe. No production imports or proxy.
// Run on a separate development computer (Node 22+):
//   node experiments/kinopoisk/lab.mjs
// For a test TV on your private LAN, set KINO_LAB_HOST to the computer's LAN IP.
// Use the test computer's IP:8899 as the MSX start parameter (HTTP, lock off).
// Restore the original start parameter afterwards. Do not change the parents' TV.
// Do not install on the production VPS or expose this port to the public Internet.
// Playback, authentication, and geographic availability remain with Kinopoisk.
// Official Android TV package: https://play.google.com/store/apps/details?id=ru.kinopoisk.tv
// MSX launch: https://benzac-de.github.io/msx-knowledge-base/overview/tips-tricks.html
// Regions: https://www.yandex.ru/support/kinopoisk/ru/viewing/conditions
// Latvia is not listed as a subscription playback region. No bypass is attempted.
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const start = {
  name: 'HeySmart TV | Kino Lab',
  version: '0.2.1',
  parameter: 'menu:{PREFIX}{SERVER}/msx/menu.json',
};
function makeMenu(origin) {
  return {
  headline: 'Кинопоиск | Эксперимент',
  menu: [{
    icon: 'movie',
    label: 'Кинопоиск',
    data: {
      type: 'pages',
      template: { type: 'separate', layout: '0,0,4,3', icon: 'msx-white-soft:movie', color: 'msx-glass' },
      items: [
        { title: 'Наш тестовый плеер', text: 'MP4, DASH, Widevine. Управление пультом.', action: 'link:' + origin + '/msx/player.html' },
        { title: 'Android TV', text: 'Открыть установленное официальное приложение', action: 'system:tvx:launch:ru.kinopoisk.tv' },
        { title: 'Кинопоиск внутри MSX', text: 'Эксперимент: официальный онлайн-кинотеатр без внешнего браузера.', action: 'link:https://hd.kinopoisk.ru/' },
        { title: 'Кинопоиск в браузере', text: 'Официальный онлайн-кинотеатр для сравнения.', action: 'link:window:https://hd.kinopoisk.ru/' },
        { title: 'Доступность', text: 'Устройства и регионы. Латвия не входит в список стран просмотра.', action: 'link:window:https://www.yandex.ru/support/kinopoisk/ru/viewing/conditions' },
      ],
    },
  }],
  };
}
export function createLabServer() {
  const playerHtml = readFileSync(new URL('./player.html', import.meta.url), 'utf8');
  const routes = new Map([
    ['/msx/start.json', start],
    ['/health', { ok: true, service: 'kinopoisk-lab' }],
  ]);
  return createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }).end(); return; }
    // MSX appends version and cache-busting parameters to descriptors.
    // Accept only those parameters on descriptor routes; no proxy or dynamic URLs.
    const [pathname, query] = (req.url || '').split(/\?(.*)/s, 2);
    const params = new URLSearchParams(query);
    const descriptor = pathname === '/msx/start.json' || pathname === '/msx/menu.json';
    const allowed = query === undefined || (descriptor && [...params.keys()].every(key => key === 'v' || key === 't'));
    if (pathname === '/msx/player.html' && (query === undefined || [...params.keys()].every(key => key === 'v' || key === 't'))) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.writeHead(200);
      res.end(req.method === 'HEAD' ? undefined : playerHtml);
      return;
    }
    // Only the start object's parameter supports MSX placeholders.
    // Use the actual bound connection address, never an untrusted Host header.
    const host = req.socket.localAddress;
    const port = req.socket.localPort;
    const origin = 'http://' + (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
    const route = allowed ? (pathname === '/msx/menu.json' ? makeMenu(origin) : routes.get(pathname)) : undefined;
    const body = JSON.stringify(route ?? { error: 'Not found' });
    res.writeHead(route ? 200 : 404);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.KINO_LAB_HOST || '127.0.0.1';
  if (!isIP(host) || host === '0.0.0.0' || host === '::') throw new Error('Specify a concrete local test IP address');
  const port = 8899;
  const server = createLabServer();
  server.listen(port, host, () => console.log('Kino Lab on ' + host + ':' + port));
}
