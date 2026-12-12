import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createPlayerLab} from './lab.mjs';
import {Script} from 'node:vm';
test('isolated player serves only approved demo and static assets',async t=>{
  const server=createPlayerLab();server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const page=await fetch(base);assert.equal(page.status,200);assert.match(await page.text(),/<video id="video"/);
  assert.match(page.headers.get('content-security-policy'),/media-src https:\/\/interactive-examples\.mdn\.mozilla\.net/);
  const catalog=await (await fetch(base+'/catalog.json')).json();assert.equal(catalog.provider,'demo');assert.equal(catalog.items.length,1);assert.equal(catalog.items[0].sources.length,2);
  for(const s of catalog.items[0].sources)assert.equal(new URL(s.url).hostname,'interactive-examples.mdn.mozilla.net');
  const js=await fetch(base+'/player.js');assert.equal(js.status,200);new Script(await js.text());
  assert.equal((await fetch(base+'/player.css')).status,200);
  for(const path of ['/msx/home.json','/health','/proxy?url=https://example.com','/catalog.json?token=x','/secret'])assert.equal((await fetch(base+path)).status,404);
  assert.equal((await fetch(base+'/catalog.json',{method:'POST'})).status,405);
});
test('only an authenticated private same-origin player can report a native media failure',async t=>{
  const key='c'.repeat(64);let failures=0,blocked=false;
  const provider={
    assertReady:async()=>{if(blocked)throw Object.assign(Error('hold'),{status:503,reviewRequired:true});},
    recordMediaFailure:async()=>{failures++;blocked=true;return {reviewRequired:true};}
  };
  const server=createPlayerLab({preview:{key,items:[{sources:[{url:'https://example.com/fixture.mp4'}]}],provider}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port,cookie='cinema_preview='+key;
  const post=headers=>fetch(base+'/media-failure',{method:'POST',headers});
  assert.equal((await post({origin:base,'x-cinema-action':'media-failure'})).status,403);
  assert.equal((await post({cookie,origin:'https://example.com','x-cinema-action':'media-failure'})).status,403);
  assert.equal((await post({cookie,origin:base})).status,403);
  assert.equal(failures,0);
  assert.equal((await fetch(base+'/media-ready',{headers:{cookie}})).status,200);
  const noted=await post({cookie,origin:base,'x-cinema-action':'media-failure'});
  assert.equal(noted.status,200);assert.deepEqual(await noted.json(),{reviewRequired:true});
  for(const path of ['/media-ready','/catalog.json']){
    const result=await fetch(base+path,{headers:{cookie}});
    assert.equal(result.status,503);assert.equal(result.headers.get('retry-after'),null);assert.equal((await result.json()).reviewRequired,true);
  }
  assert.equal(failures,1);
});
