import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {buildPreviewItem} from './filmix-preview.mjs';
import {createPlayerLab} from './lab.mjs';

test('private preview selects only verified HTTPS MP4 options, preferring 720p',async()=>{
  const doc={channels:[{title:'FullHD (1080)',stream_url:'http://media.example/1080.mp4'},{title:'720p',stream_url:'http://media.example/720.mp4'},{title:'480p',stream_url:'http://media.example/480.mp4'}]};
  const item=await buildPreviewItem(doc,'Test',async(_doc,title)=>({status:title==='480p'?403:200,contentType:'video/mp4'}));
  assert.deepEqual(item.sources,[{label:'720p',url:'https://media.example/720.mp4'},{label:'FullHD (1080)',url:'https://media.example/1080.mp4'}]);
  await assert.rejects(buildPreviewItem(doc,'Test',async()=>({status:403})),/No verified/);
});
test('private preview requires session cookie, rejects cross-site requests and never offers a media proxy',async t=>{
  const key='a'.repeat(64);
  const items=[{id:'one',title:'Test',description:'Test',sources:[{label:'720p',url:'https://media.example/secret.mp4'}]}];
  const server=createPlayerLab({preview:{key,items}});server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const denied=await fetch(base+'/catalog.json');assert.equal(denied.status,403);assert.doesNotMatch(await denied.text(),/secret/);
  const opened=await fetch(base+'/open/'+key,{redirect:'manual'});assert.equal(opened.status,303);assert.equal(opened.headers.get('location'),'/');
  assert.match(opened.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
  const headers={cookie:'cinema_preview='+key};
  const page=await fetch(base+'/',{headers});assert.equal(page.status,200);assert.match(page.headers.get('content-security-policy'),/media-src https:\/\/media\.example;/);
  const catalog=await fetch(base+'/catalog.json',{headers});assert.deepEqual(await catalog.json(),{provider:'filmix-preview',items});
  assert.equal((await fetch(base+'/catalog.json',{headers:{...headers,'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await fetch(base+'/proxy?url=https://media.example/secret.mp4',{headers})).status,404);
});