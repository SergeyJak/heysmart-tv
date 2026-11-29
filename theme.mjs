import { deflateSync } from 'node:zlib';

export const midnight = Object.freeze({
  background:'#090D15', surface:'#151E2B', panel:'#101923',
  key:'#202C3A', utility:'#18232F', accent:'#55E6CA',
  accentSurface:'#16453F', violet:'#252039', muted:'#A8B7CA', track:'#344554'
});
export const backdrop = (base, showVideo = false) => base ? {
  background: base + '/msx/art/midnight.png?v=1',
  transparent: showVideo ? 2 : 0
} : {};
export const effectsAction = '[settings:rounded_style:1|settings:animate:2|settings:visual_execution:1|success:Плавные эффекты включены]';
export const noEffectsAction = '[settings:animate:0|settings:visual_execution:0|success:Анимация отключена]';
// Genre covers share a horizon, a light source and a dark foreground for the native title.
const genres = [
  ['#332746','#926584','#efbfaa','<path d="m-62-58 132 58-132 58z"/>'],
  ['#133742','#447e80','#a8dcc6','<circle r="55"/><ellipse rx="100" ry="23" transform="rotate(-30)"/>'],
  ['#1d3146','#52768b','#a6d2dc','<circle r="68"/><ellipse rx="32" ry="68"/><path d="M-66 0H66m-117-42q51 26 102 0m-102 84q51-26 102 0"/>'],
  ['#342741','#906381','#ecc1ce','<path d="m0-74 20 49 55 6-42 36 11 54L0 42l-44 29 11-54-42-36 55-6z"/>'],
  ['#163a3c','#467b69','#caf1b5','<path d="m-87 50 70-100 27 39 25-37 61 98z"/>'],
  ['#413347','#ad786c','#ffddaf','<circle r="40"/><path d="M0-83v15m0 136v15m-83-83h15m136 0h15M-58-58l11 11m94 94 11 11M58-58 47-47m-94 94-11 11"/>'],
  ['#282746','#726393','#d9c6fb','<path d="M-76-20v40m25-66v92m26-65v38M0-68V68m26-110v84m25-67v50m25-36v22"/>'],
  ['#193342','#456777','#b3d6d7','<rect x="-78" y="-52" width="156" height="96" rx="14"/><path d="M-34 65h68M0 44v21"/>']
];
export function genreArt(index) {
  const [dark, light, ink, glyph] = genres[index] || genres[7];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
    <defs><linearGradient id="sky" x2="1" y2=".7"><stop stop-color="${dark}"/><stop offset="1" stop-color="${light}"/></linearGradient></defs>
    <rect width="960" height="540" fill="url(#sky)"/>
    <circle cx="710" cy="206" r="139" fill="none" stroke="${ink}" opacity=".17" stroke-width="2"/>
    <g transform="translate(710 206)" fill="none" stroke="${ink}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>
    <path d="M0 240Q230 190 460 340T960 303V540H0Z" fill="${dark}" opacity=".54"/>
    <path d="M0 300Q190 275 420 384T960 365V540H0Z" fill="${dark}"/>
  </svg>`;
}
export function tone(text, color=midnight.muted) {
  return '{txt:'+color+':'+text+'}';
}

// Generate a valid, compact PNG once at module load; no native dependencies.
function crc32(buf) {
  let c=0xffffffff;
  for(const byte of buf) {
    c^=byte;
    for(let i=0;i<8;i++) c=(c>>>1)^((c&1)?0xedb88320:0);
  }
  return (c^0xffffffff)>>>0;
}
function chunk(type,data) {
  const tag=Buffer.from(type), payload=Buffer.concat([tag,data]);
  const len=Buffer.alloc(4), crc=Buffer.alloc(4);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(payload));
  return Buffer.concat([len,payload,crc]);
}
function encodePng(width, height, raw, alpha = false) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',header),
    chunk('IDAT',deflateSync(raw)), chunk('IEND',Buffer.alloc(0))
  ]);
}

function makeBackdrop() {
  const w=480,h=270,raw=Buffer.alloc((w*3+1)*h);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const u=x/w,v=y/h,a=Math.exp(-((u-.15)**2*7+(v-.1)**2*8)),b=Math.exp(-((u-.95)**2*10+(v-.95)**2*10));
    const i=y*(w*3+1)+1+x*3;
    raw[i]=Math.round(9+4*a+11*b);raw[i+1]=Math.round(13+17*a+3*b);raw[i+2]=Math.round(21+15*a+15*b);
  }
  return encodePng(w,h,raw);
}
export const backgroundPng=makeBackdrop();

function makePlaybackShade() {
  const width = 432, height = 144;
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const depth = y / (height - 1);
    const opacity = Math.round(246 * (depth * depth * (3 - 2 * depth)));
    raw.fill(Buffer.from([5, 9, 15, opacity]), y * stride + 1, (y + 1) * stride);
  }
  return encodePng(width, height, raw, true);
}
export const playbackShadePng = makePlaybackShade();

// Keep the horizon and focal points inside the centre crop of both MSX cards.
const liveScene = `
  <defs>
    <linearGradient id="sky" x2=".9" y2=".8"><stop stop-color="#103445"/><stop offset=".62" stop-color="#19676d"/><stop offset="1" stop-color="#67b697"/></linearGradient>
    <linearGradient id="ridge" x2=".2" y2="1"><stop stop-color="#338a83"/><stop offset="1" stop-color="#15444d"/></linearGradient>
    <pattern id="water" width="30" height="13" patternUnits="userSpaceOnUse"><path d="M2 6h15" stroke="#87d6c7" stroke-opacity=".35" stroke-width="2"/></pattern>
  </defs>
  <rect width="960" height="540" fill="url(#sky)"/>
  <g transform="translate(690 209)" fill="none" stroke="#a1ebd2">
    <circle r="125" opacity=".16"/><circle r="105" opacity=".36"/><circle r="85" opacity=".6"/>
    <circle r="67" fill="#bbf6d4" stroke="none"/>
  </g>
  <path d="M0 213Q108 198 243 273T526 273Q617 228 683 234T960 169V540H0Z" fill="url(#ridge)"/>
  <path d="M0 273Q168 244 296 306T620 302T960 229V540H0Z" fill="#18565d"/>
  <path d="M0 306Q173 271 358 330T700 312T960 270V540H0Z" fill="#123c48"/>
  <path d="M0 371Q188 337 376 369T718 347T960 306V540H0Z" fill="#297078"/>
  <path d="M345 370Q560 401 722 349L839 343Q688 391 567 430Z" fill="url(#water)"/>
  <path d="M0 361Q119 330 277 389T612 444T960 404V540H0Z" fill="#102f3c"/>`;

const cinemaScene = `
  <defs>
    <linearGradient id="sky" x2=".9" y2="1"><stop stop-color="#201d42"/><stop offset=".5" stop-color="#593962"/><stop offset="1" stop-color="#b06e76"/></linearGradient>
    <linearGradient id="orb" x2=".8" y2=".8"><stop stop-color="#ffdcab"/><stop offset=".57" stop-color="#e99fa3"/><stop offset="1" stop-color="#a36993"/></linearGradient>
  </defs>
  <rect width="960" height="540" fill="url(#sky)"/>
  <g fill="#ffe9db"><circle cx="227" cy="103" r="2"/><circle cx="424" cy="58" r="1.6"/><circle cx="354" cy="167" r="2.5"/><circle cx="736" cy="86" r="1.8"/><circle cx="782" cy="243" r="2"/><circle cx="288" cy="212" r="1.5"/></g>
  <g transform="translate(551 198) rotate(-23)">
    <ellipse rx="179" ry="35" fill="none" stroke="#eaacb1" stroke-width="4"/>
    <circle r="92" fill="url(#orb)"/>
    <path d="M-179 0a179 35 0 0 0 358 0" fill="none" stroke="#ffddba" stroke-width="8"/>
    <path d="M-191 0a191 42 0 0 0 382 0" fill="none" stroke="#dba9b4" stroke-width="2"/>
  </g>
  <path d="M0 287L129 254 290 344 411 303 493 335 675 264 771 293 960 234V540H0Z" fill="#654365"/>
  <path d="M0 269L171 311 264 374 454 391 655 327 730 347 960 282V540H0Z" fill="#432e50"/>
  <path d="M0 336L160 328 293 402 539 424 733 372 960 408V540H0Z" fill="#2b263f"/>`;

export function heroArt(kind) {
  const cinema = kind === 'filmix';
  const scene = cinema ? cinemaScene : liveScene;
  const light = cinema ? '#ffd4ac' : '#b4f9dc';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
    <defs><radialGradient id="light"><stop stop-color="${light}" stop-opacity=".25"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient></defs>
    ${scene}
    <ellipse cx="${cinema ? 551 : 690}" cy="200" rx="250" ry="190" fill="url(#light)" opacity=".65">
      <animate attributeName="opacity" values=".65;1;.65" dur="8s" repeatCount="2" fill="freeze"/>
    </ellipse>
  </svg>`;
}
