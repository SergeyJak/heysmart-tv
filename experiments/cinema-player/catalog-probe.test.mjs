import test from 'node:test';
import assert from 'node:assert/strict';
import {portalPageUrl,createCatalogProbe,describeCatalog} from './catalog-probe.mjs';
const device='02:00:00:00:00:01';
const session='<channels><channel><title>Каталог</title><playlist_url>http://fork.filmix.dev/fork/catalog/example-placeholder</playlist_url></channel></channels>';
const home='<channels><channel><title>Фильмы</title><playlist_url>http://fork.filmix.dev/fork/films?q=1&amp;box_mac=old</playlist_url></channel><channel><title>Demo</title><stream_url>https://media.example/demo.mp4</stream_url></channel></channels>';
const films='<channels><channel><title>Test</title><description>Metadata only</description></channel></channels>';
const response=(body,type='text/xml; charset=utf-8')=>new Response(body,{headers:{'content-type':type}});
test('catalog probe uses TLS and the same activated device across pages, never fetches media',async()=>{
  const seen=[];
  const probe=createCatalogProbe(device,async(url,options)=>{
    seen.push(new URL(url));assert.equal(options.redirect,'error');
    return response(seen.length===1?home:films);
  });
  const doc=await probe.home(session);
  const next=await probe.category(doc,'Фильмы');
  assert.equal(next.channels[0].title,'Test');
  assert.equal(seen.length,2);
  assert.ok(seen.every(u=>u.origin==='https://fork.filmix.dev'&&u.searchParams.get('box_mac')===device));
  assert.equal(seen[1].searchParams.get('q'),'1');
  const summary=describeCatalog(doc);
  assert.equal(summary.channels,2);assert.equal(summary.pages,1);assert.equal(summary.streams,1);
  assert.equal(summary.fields.playlist_url,1);
  assert.ok(!JSON.stringify(summary).includes(device));
  assert.ok(!JSON.stringify(summary).includes('https://'));
  await assert.rejects(probe.category(doc,'Demo'),/not found/);
});
test('probe rejects external destinations, unsafe schemes, fragments and missing activation',async()=>{
  for(const url of ['https://other.example/fork/a','https://fork.filmix.dev.evil/fork/a','https://user@fork.filmix.dev/fork/a','https://fork.filmix.dev:444/fork/a','https://fork.filmix.dev/fork/a#action','https://fork.filmix.dev/admin','javascript:alert(1)'])assert.throws(()=>portalPageUrl(url,device),/Unsupported/);
  const probe=createCatalogProbe(device,async()=>{throw new Error('must not fetch');});
  await assert.rejects(probe.home('<channels><channel><title>Добавьте устройство</title></channel></channels>'),/activated/);
  await assert.rejects(probe.home(session),/no URL logged/);
});
test('probe rejects non-XML and oversized responses',async()=>{
  await assert.rejects(createCatalogProbe(device,async()=>response('html','text/html')).home(session),/content type/);
  await assert.rejects(createCatalogProbe(device,async()=>response(' '.repeat(512*1024+1))).home(session),/exceeds limit/);
});
