import { deflateSync } from 'node:zlib';

export const midnight = Object.freeze({
  background:'#090D15', surface:'#151E2B', panel:'#101923',
  key:'#202C3A', utility:'#18232F', accent:'#55E6CA',
  accentSurface:'#16453F', violet:'#252039', muted:'#A8B7CA', track:'#344554'
});
export const backdrop = base => base ? {background:base+'/msx/art/midnight.png?v=1',transparent:2} : {};
export const effectsAction = '[settings:rounded_style:1|settings:animate:2|settings:visual_execution:1|success:Плавные эффекты включены]';
export const noEffectsAction = '[settings:animate:0|settings:visual_execution:0|success:Анимация отключена]';
export const categoryIcon = rank => ['movie','school','public','theaters','sports-soccer','child-care','music-note'][rank] || 'live-tv';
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
function makeBackdrop() {
  const w=480,h=270,raw=Buffer.alloc((w*3+1)*h),ihdr=Buffer.alloc(13);
  ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h,4); ihdr[8]=8; ihdr[9]=2;
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const u=x/w,v=y/h,a=Math.exp(-((u-.15)**2*7+(v-.1)**2*8)),b=Math.exp(-((u-.95)**2*10+(v-.95)**2*10));
    const i=y*(w*3+1)+1+x*3;
    raw[i]=Math.round(9+4*a+11*b);raw[i+1]=Math.round(13+17*a+3*b);raw[i+2]=Math.round(21+15*a+15*b);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export const backgroundPng=makeBackdrop();

export function heroArt(kind) {
  const film=kind==='filmix', base=film?'#211B35':'#112A32', bright=film?'#AB92F4':'#55E6CA';
  const graphic=film
    ? '<g transform="translate(555 112) rotate(-9 135 110)" fill="none" stroke="'+bright+'" stroke-width="7"><rect x="0" y="52" width="276" height="178" rx="24"/><path d="M0 52V8h276v44M48 8l33 44m43-44 33 44m43-44 33 44"/><path d="M112 94l76 47-76 47z" fill="'+bright+'" stroke="none"/></g>'
    : '<g fill="none" stroke="'+bright+'" stroke-width="7"><rect x="537" y="103" width="304" height="183" rx="26"/><path d="M600 321h174M687 286v35"/><path d="M649 153l91 42-91 46z" fill="'+bright+'" stroke="none"/></g>';
  // Static first frame remains legible when the platform does not support SVG SMIL.
  return '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><defs><radialGradient id="glow"><stop stop-color="'+bright+'" stop-opacity=".2"/><stop offset="1" stop-color="'+bright+'" stop-opacity="0"/></radialGradient><linearGradient id="bg" x2="1" y2="1"><stop stop-color="'+base+'"/><stop offset="1" stop-color="#101621"/></linearGradient></defs><rect width="960" height="540" fill="url(#bg)"/><ellipse cx="740" cy="180" rx="430" ry="330" fill="url(#glow)" opacity=".75"><animate attributeName="opacity" values=".75;1;.75" dur="8s" repeatCount="2" fill="freeze"/></ellipse>'+graphic+'<path d="M44 44h98" stroke="'+bright+'" stroke-width="5" stroke-linecap="round" opacity=".85"/></svg>';
}
