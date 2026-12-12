// A bounded HEAD check, never a stream proxy or redirect follower.
import {retryAfterSeconds} from './provider-cooldown.mjs';
import {lookup} from 'node:dns/promises';
import {BlockList,isIP} from 'node:net';
import {request} from 'node:https';

const nonPublic=new BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])nonPublic.addSubnet(ip,bits,'ipv4');
export function isPublicIPv4(ip){return isIP(ip)===4&&!nonPublic.check(ip,'ipv4');}
async function publicHead(url){
  const host=url.hostname;
  const addresses=await lookup(host,{all:true,family:4});
  if(!addresses.length||addresses.some(a=>!isPublicIPv4(a.address)))throw new Error('Public IPv4 required');
  const ip=addresses[0].address;
  return new Promise((resolve,reject)=>{
    const req=request(url,{method:'HEAD',agent:false,family:4,autoSelectFamily:false,signal:AbortSignal.timeout(10000),lookup:(_host,options,cb)=>options.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4)},res=>{
      const type=String(res.headers['content-type']||'').split(';')[0].trim().toLowerCase();
      const result={status:res.statusCode,contentType:type==='video/mp4'||type==='application/octet-stream'?type:'other',byteRanges:String(res.headers['accept-ranges']||'').toLowerCase()==='bytes'};
      if(res.statusCode===429)result.retryAfter=retryAfterSeconds(res.headers['retry-after']);
      resolve(result);
      res.destroy();
    });
    req.on('error',reject);req.end();
  });
}
export function mediaHttpsUrl(doc,title){
  const matches=doc.channels.filter(c=>c.title===title&&typeof c.stream_url==='string');
  if(matches.length!==1)throw new Error('Unique media quality required');
  const value=matches[0].stream_url.trim();
  if(value.length>16384||/[\u0000-\u0020\u007f\\]/.test(value))throw new Error('Unsupported media descriptor');
  let u;try{u=new URL(value);}catch{throw new Error('Unsupported media descriptor');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port||u.hash||!u.pathname.toLowerCase().endsWith('.mp4')||u.hostname.includes(':')||(isIP(u.hostname)&&!isPublicIPv4(u.hostname)))throw new Error('Unsupported media descriptor');
  u.protocol='https:';
  return u;
}
// Normal playback only validates the descriptor and DNS. It does not contact the CDN.
// An optional HEAD remains available for explicit transport diagnostics.
export async function prepareMediaUrl(doc,title,resolve=lookup){
  const u=mediaHttpsUrl(doc,title);
  const addresses=await resolve(u.hostname,{all:true,family:4});
  if(!Array.isArray(addresses)||!addresses.length||addresses.some(a=>!isPublicIPv4(a.address)))throw new Error('Public IPv4 required');
  return u;
}
export async function probeMediaHttps(doc,title,head=publicHead){
  const u=mediaHttpsUrl(doc,title);
  try{
    const result=await head(u);
    return {title,transport:'https',...result};
  }catch(error){
    const safeCodes=['ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','ECONNRESET','EHOSTUNREACH','ERR_TLS_CERT_ALTNAME_INVALID','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','EPROTO','ABORT_ERR'];
    return {title,transport:'https',error:safeCodes.includes(error.code)?error.code:'unavailable'};
  }
}

export async function checkSelectedMedia(doc,title,probe=probeMediaHttps){
  const result=await probe(doc,title);
  if(result.status===429)throw Object.assign(Error('Media requests are paused'),{status:429,retryAfter:result.retryAfter||3600});
  return result;
}
