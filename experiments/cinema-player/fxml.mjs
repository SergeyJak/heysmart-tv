// Minimal data-only subset of the public FXML JSON specification.
// No remote requests, credentials, device impersonation, or executable tags.
const MAX_BYTES=512*1024, MAX_ITEMS=500;
const text=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
const own=(o,k)=>Object.hasOwn(o,k);
function url(value,base,allowed){
  if(typeof value!=='string'||value.length>4096||!value.trim()||/[\u0000-\u0020\u007f\\]/.test(value))return null;
  try{
    const u=new URL(value,base);
    if(u.protocol!=='https:'||u.username||u.password||u.hash||!allowed.has(u.origin))return null;
    return u.href;
  }catch{return null;}
}
export function parseFxmlJson(raw,{baseUrl,portalOrigins=[],mediaOrigins=[],imageOrigins=[]}={}){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES)throw new Error('FXML document exceeds limit or is not text');
  const base=new URL(baseUrl);
  const portals=new Set(portalOrigins),media=new Set(mediaOrigins),images=new Set(imageOrigins);
  if(base.protocol!=='https:'||base.username||base.password||!portals.has(base.origin))throw new Error('Unapproved portal origin');
  const doc=JSON.parse(raw);
  if(!doc||typeof doc!=='object'||Array.isArray(doc)||!Array.isArray(doc.channels))throw new Error('Invalid FXML channels');
  if(doc.channels.length>MAX_ITEMS)throw new Error('Too many FXML items');
  const result={title:text(doc.title,160),layout:doc.typeList==='start'?'tiles':'list',items:[],unsupported:0};
  // Commands, parser hooks, HTML templates, request overrides and device identifiers
  // are intentionally not interpreted. Search remains disabled until its contract is known.
  const globalUnsupported=Object.keys(doc).some(k=>k.startsWith('all_')||['parse','parser','mb_parser','script','js','local','cors','headers','cookie'].includes(k));
  for(const entry of doc.channels){
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||!text(entry.title,160)){result.unsupported++;continue;}
    const common={title:text(entry.title,160),description:text(entry.description,800),image:url(entry.logo_30x30,base,images)};
    const flags=['parse','parser','mb_parser','search_on','script','js','headers','cookie','playlist_url2','subtitles','template','yellow_url','local','cors'];
    const unsafe=globalUnsupported||flags.some(k=>own(entry,k));
    // Per specification, a stream takes precedence over a playlist.
    const stream=own(entry,'stream_url');
    const target=stream?url(entry.stream_url,base,media):url(entry.playlist_url,base,portals);
    if(unsafe||!target){result.items.push({...common,kind:'unsupported'});result.unsupported++;continue;}
    result.items.push({...common,kind:stream?'video':'page',url:target});
  }
  return result;
}
