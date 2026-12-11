import {parseFxmlJson} from './fxml.mjs';

// Intentionally restricted legacy ForkPlayer XML subset, not a general XML parser.
// Only channels/channel and flat text fields; no DTD, external entities, attributes,
// namespaces, processing instructions (except UTF-8 declaration), or nested markup.
const MAX_BYTES=512*1024,MAX_ITEMS=500;
const invalid=()=>{throw new Error('Unsupported or malformed ForkPlayer XML');};
function decode(s,repairBareAmpersands=false){
  // Filmix occasionally emits literal ampersands in flat text. Never repair markup,
  // CDATA, or entity declarations; decode only recognized XML character references.
  if(repairBareAmpersands)s=s.replace(/&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/g,'&amp;');
  if(/<|]]>/.test(s)||/&(?!(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/.test(s))invalid();
  return s.replace(/&([^;]+);/g,(_,name)=>{
    const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
    if(Object.hasOwn(named,name))return named[name];
    const n=name.startsWith('#x')?Number.parseInt(name.slice(2),16):Number(name.slice(1));
    if(!Number.isInteger(n)||!(n===9||n===10||n===13||n>=32&&n<=0xd7ff||n>=0xe000&&n<=0xfffd||n>=0x10000&&n<=0x10ffff))invalid();
    return String.fromCodePoint(n);
  });
}
export function readFxmlXml(raw,{repairBareAmpersands=false}={}){
  if(typeof raw!=='string'||Buffer.byteLength(raw)>MAX_BYTES)throw new Error('FXML document exceeds limit or is not text');
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(raw))invalid();
  const xml=raw.replace(/^\uFEFF/,'').replace(/^\s*<\?xml\s+version\s*=\s*(['"])1\.0\1(?:\s+encoding\s*=\s*(['"])UTF-8\2)?\s*\?>/i,'');
  const tokens=/<\!\[CDATA\[([\s\S]*?)\]\]>|<!--([\s\S]*?)-->|<(\/?)([A-Za-z_][A-Za-z0-9_-]*)(\s*\/?)>|([^<]+)/gy;
  const doc=Object.create(null);doc.channels=[];
  let root=false,closed=false,entry=null,field=null,value='',position=0;
  while(position<xml.length){
    tokens.lastIndex=position;
    const m=tokens.exec(xml);if(!m)invalid();position=tokens.lastIndex;
    if(m[2]!==undefined){if(m[2].includes('--'))invalid();continue;}
    if(m[1]!==undefined||m[6]!==undefined){
      const str=m[1]!==undefined?m[1]:decode(m[6],repairBareAmpersands&&field!==null);
      if(field!==null)value+=str;
      else if(m[1]!==undefined||str.trim())invalid();
      continue;
    }
    const closing=m[3]==='/',tag=m[4],empty=m[5].includes('/');
    if(closing&&empty)invalid();
    if(field!==null){
      if(!closing||tag!==field)invalid();
      const target=entry||doc;
      if(Object.hasOwn(target,field))invalid();
      target[field]=value.trim();field=null;value='';continue;
    }
    if(!root){if(closing||tag!=='channels')invalid();root=true;closed=empty;continue;}
    if(closed)invalid();
    if(closing){
      if(tag==='channel'&&entry){doc.channels.push(entry);entry=null;if(doc.channels.length>MAX_ITEMS)throw new Error('Too many FXML items');continue;}
      if(tag==='channels'&&!entry){closed=true;continue;}
      invalid();
    }
    if(tag==='channel'&&!entry){
      entry=Object.create(null);
      if(empty){doc.channels.push(entry);entry=null;if(doc.channels.length>MAX_ITEMS)throw new Error('Too many FXML items');}
      continue;
    }
    if(tag==='channels'||tag==='channel')invalid();
    const target=entry||doc;
    if(Object.hasOwn(target,tag))invalid();
    if(empty){target[tag]='';continue;}
    field=tag;value='';
  }
  if(!root||!closed||entry||field!==null)invalid();
  return doc;
}
export function parseFxmlXml(raw,options){
  return parseFxmlJson(JSON.stringify(readFxmlXml(raw)),options);
}
