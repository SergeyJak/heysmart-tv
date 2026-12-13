import test from 'node:test';
import assert from 'node:assert/strict';
import {portalPageUrl,createCatalogProbe,describeCatalog,describeStreams} from './catalog-probe.mjs';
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

test('film detail probe follows only a unique poster-bearing card and summarizes fields without URL values',async()=>{
  const seen=[];
  const probe=createCatalogProbe(device,async(url)=>{seen.push(url);return response('<channels><channel><title>HD</title><stream_url>https://media.example/private-token</stream_url></channel></channels>');});
  const page={channels:[{title:'Genre',playlist_url:'/fork/genre'},{title:'Film',logo_30x30:'https://img.example/cover',playlist_url:'/fork/details/example'},{title:'Stream',logo_30x30:'https://img.example/cover',stream_url:'https://media.example/demo',playlist_url:'/fork/details/other'}]};
  const result=await probe.filmDetails(page,'Film');
  assert.equal(seen.length,1);assert.equal(new URL(seen[0]).searchParams.get('box_mac'),device);
  assert.equal(describeCatalog(result).streams,1);
  assert.ok(!JSON.stringify(describeCatalog(result)).includes('private-token'));
  await assert.rejects(probe.filmDetails(page,'Genre'),/Unique/);
  await assert.rejects(probe.filmDetails(page,'Stream'),/Unique/);
  await assert.rejects(probe.filmDetails({channels:[page.channels[1],page.channels[1]]},'Film'),/Unique/);
  assert.equal(seen.length,1);
});

test('playback option probe reads XML metadata only and rejects direct stream or ambiguous choices',async()=>{
  const seen=[];
  const probe=createCatalogProbe(device,async(url)=>{seen.push(url);return response('<channels><channel><title>1080</title><stream_url>https://media.example/private-token</stream_url></channel></channels>');});
  const doc={channels:[{title:'MVO',playlist_url:'/fork/option/example'},{title:'Direct',playlist_url:'/fork/other',stream_url:'https://media.example/demo'}]};
  const result=await probe.playbackOptions(doc,'MVO');
  assert.equal(describeCatalog(result).streams,1);
  assert.equal(seen.length,1);
  assert.ok(!JSON.stringify(describeCatalog(result)).includes('private-token'));
  await assert.rejects(probe.playbackOptions(doc,'Direct'),/Unique/);
  await assert.rejects(probe.playbackOptions({channels:[doc.channels[0],doc.channels[0]]},'MVO'),/Unique/);
  assert.equal(seen.length,1);
});

test('media diagnostics classify direct formats and hide all signed URL values',()=>{
  const doc={channels:[{title:'1080',stream_url:'https://cdn.example/path/private.m3u8?token=secret'},{title:'720',stream_url:'https://cdn.example/private.mp4#action'},{title:'480',stream_url:'http://cdn.example/file.mp4'},{title:'command',stream_url:'javascript:alert(1)'},{title:'multiple',stream_url:'https://a.example/x https://b.example/y'},{title:'credential',stream_url:'https://secret:pass@cdn.example/file.mp4'}]};
  const formats=describeStreams(doc);
  assert.equal(formats[0].format,'m3u8');assert.equal(formats[0].protocol,'https');assert.equal(formats[0].query,true);assert.equal(formats[0].plainUrl,true);
  assert.equal(formats[1].fragment,true);assert.equal(formats[1].plainUrl,false);
  assert.equal(formats[2].format,'mp4');assert.equal(formats[2].protocol,'http');
  assert.ok(formats.slice(3).every(x=>x.protocol==='unknown'&&!x.plainUrl));
  assert.doesNotMatch(JSON.stringify(formats),/secret|private|cdn\.example|token=/);
});

test('search uses advertised same-host endpoint and safely encodes one explicit query',async()=>{
  const seen=[];
  const probe=createCatalogProbe(device,async url=>{seen.push(new URL(url));return response(films);});
  const entry={title:'Поиск',search_on:'Введите название',playlist_url:'http://fork.filmix.dev/fork/search?existing=1'};
  const doc={channels:[entry]};
  await probe.search(doc,'Леон & фильм');
  assert.equal(seen.length,1);
  assert.equal(seen[0].searchParams.get('search'),'Леон & фильм');
  assert.equal(seen[0].searchParams.get('box_mac'),device);
  assert.equal(seen[0].searchParams.get('existing'),'1');
  await assert.rejects(probe.search({channels:[{...entry,playlist_url:'https://example.com/fork/search'}]},'Test'));
  await assert.rejects(probe.search({channels:[{...entry,parser:'unsafe'}]},'Test'),{status:404});
  await assert.rejects(probe.search(doc,' '),{status:400});
  assert.equal(seen.length,1);
});
