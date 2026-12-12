import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPrivateCatalog} from './filmix-catalog.mjs';
import {createProviderCooldown} from './provider-cooldown.mjs';

test('normal catalog factory prepares one media URL with zero HTTP calls to the CDN and honors the shared gate',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cinema-normal-path-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const trace=[],provider=createProviderCooldown(dir);
  const channel=body=>'<channels><channel>'+body+'</channel></channels>';
  const page=(name,next,extra='')=>channel('<title>'+name+'</title><playlist_url>/fork/'+next+'</playlist_url>'+extra);
  const pages={
    '/fork/home':page('Фильмы','films'),
    '/fork/films':page('Фильм','details','<logo_30x30>https://img.example.test/cover.jpg</logo_30x30>'),
    '/fork/details':page('Озвучка','quality'),
    '/fork/quality':channel('<title>720p</title><stream_url>https://media.example.test/video.mp4</stream_url>')
  };
  const catalog=createPrivateCatalog({
    device:'02:00:00:00:00:01',session:page('Каталог','home'),provider,
    fetcher:async(url,options)=>{
      const u=new URL(url);
      assert.equal(u.origin,'https://fork.filmix.dev');assert.notEqual(options.method,'HEAD');
      assert.ok(pages[u.pathname]);
      trace.push(u.pathname);
      return new Response(pages[u.pathname],{headers:{'content-type':'text/xml'}});
    },
    resolve:async(host,options)=>{
      assert.deepEqual(options,{all:true,family:4});
      trace.push('DNS '+host);
      return [{address:'8.8.8.8',family:4}];
    }
  });
  const films=await catalog.home(), voices=await catalog.navigate(films.items[0].id), options=await catalog.navigate(voices.items[0].id);
  const id=options.items[0].id;
  assert.equal((await catalog.play(id)).sources[0].url,'https://media.example.test/video.mp4');
  assert.deepEqual(trace,['/fork/home','/fork/films','/fork/details','/fork/quality','DNS media.example.test']);
  await provider.recordMediaFailure();
  await assert.rejects(catalog.play(id),{status:503,reviewRequired:true});
  assert.equal(trace.length,5,'review pause blocks before DNS or HTTP');
});
