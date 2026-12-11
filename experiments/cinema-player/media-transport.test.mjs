import test from 'node:test';
import assert from 'node:assert/strict';
import {isPublicIPv4,probeMediaHttps} from './media-transport.mjs';

const doc=url=>({channels:[{title:'720p',stream_url:url}]});
test('explicit transport diagnostic tests HTTPS only, preserves path and hides signed URLs',async()=>{
  let seen;
  const result=await probeMediaHttps(doc('http://media.example/private.mp4?token=secret'),'720p',async u=>{
    seen=u.href;return {status:200,contentType:'video/mp4',byteRanges:true};
  });
  assert.equal(seen,'https://media.example/private.mp4?token=secret');
  assert.deepEqual(result,{title:'720p',transport:'https',status:200,contentType:'video/mp4',byteRanges:true});
  assert.doesNotMatch(JSON.stringify(result),/media\.example|private|secret/);
});
test('unsafe media descriptors cannot initiate a diagnostic request',async()=>{
  let calls=0;
  for(const url of ['http://127.0.0.1/a.mp4','http://192.168.1.1/a.mp4','http://[::1]/a.mp4','http://user:pass@media.example/a.mp4','http://media.example:8080/a.mp4','http://media.example/a.mp4#action','http://media.example/a.m3u8','file:///tmp/a.mp4']){
    await assert.rejects(probeMediaHttps(doc(url),'720p',async()=>{calls++;}),/Unsupported/);
  }
  assert.equal(calls,0);
  assert.equal(isPublicIPv4('8.8.8.8'),true);
  for(const ip of ['0.0.0.0','10.1.2.3','100.64.1.2','127.0.0.1','169.254.169.254','172.31.0.1','192.168.1.1','198.18.0.1','224.1.1.1','255.255.255.255','::1'])assert.equal(isPublicIPv4(ip),false);
});
test('failed TLS probe reports only a sanitized error code, no fallback',async()=>{
  const result=await probeMediaHttps(doc('http://media.example/private.mp4'),'720p',async()=>{throw Object.assign(new Error('private URL'),{code:'ECONNREFUSED'});});
  assert.deepEqual(result,{title:'720p',transport:'https',error:'ECONNREFUSED'});
});
