import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from './server.mjs';

async function start(t, token, fetcher) {
  const server = createServer({
    PUBLIC_BASE_URL:'https://example.test', FILMIX_ACTION:'menu:https://film.example.test/',
    ...(token ? {TMDB_READ_TOKEN:token} : {})
  }, { cinemaFetch:fetcher });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
}
const item = (id, fields={}) => ({
  id, title:'Фильм '+id, release_date:'2026-09-10', genre_ids:[53], vote_count:35, vote_average:8.1,
  overview:'Описание.', backdrop_path:'/test.jpg', ...fields
});
const SEP = 60 * 1000;
test('cinema only adds a tile when configured and does not change TV or Filmix actions',async t=>{
  const off=await start(t);
  const on=await start(t,'private-test-key');
  const get=async base=>(await (await fetch(base+'/msx/home.json')).json()).pages[0].items;
  const before=await get(off), after=await get(on);
  assert.deepEqual(before.map(x=>x.id),['tv','filmix']);
  assert.deepEqual(after.map(x=>x.id),['tv','filmix','cinema']);
  assert.deepEqual(after.slice(0,2).map(x=>x.action),before.map(x=>x.action));
  assert.equal(after[2].action,'link:https://example.test/msx/cinema?from=msx');
  assert.equal((await fetch(off+'/msx/cinema')).status,404);
  const page=await fetch(on+'/msx/cinema');
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/script-src 'self'/);
  const html=await page.text();
  assert.match(html,/Киноафиша/);
  assert.doesNotMatch(html,/private-test-key/);
});

test('three sanitized TMDB rows share one refresh and never expose token or upstream errors',async t=>{
  const calls=[];
  const base=await start(t,'private-test-key',async (url, opts)=>{
    calls.push([new URL(url),opts]);
    if(url.includes('/trending/tv/')) return Response.json({results:[{...item(2), title:undefined,name:'Сериал',first_air_date:'2026-08-03'}]});
    if(url.includes('/trending/movie/')) return Response.json({results:[item(1),item(1),item(8,{adult:true}),item(9,{backdrop_path:'//evil.test/image.jpg'})]});
    if(url.includes('/discover/movie')) return Response.json({results:[item(3,{release_date:new Date().toISOString().slice(0,10)}),item(4,{release_date:'2099-12-30'})]});
    throw Error('unexpected route');
  });
  const result=await Promise.all(Array.from({length:5},()=>fetch(base+'/msx/cinema/catalog')));
  assert.deepEqual(result.map(r=>r.status),Array(5).fill(200));
  assert.equal(calls.length,3);
  assert.ok(calls.every(([u,o])=>u.origin==='https://api.themoviedb.org'&&o.headers.Authorization==='Bearer private-test-key'&&u.searchParams.get('language')==='ru-RU'&&!u.href.includes('private-test-key')));
  const payload=await result[0].text();
  assert.doesNotMatch(payload,/private-test-key|evil\.test/);
  const data=JSON.parse(payload);
  assert.deepEqual(data.rows.map(x=>x.id),['movies','series','new']);
  assert.deepEqual(data.rows.map(x=>x.items.map(i=>i.id)),[[1,9],[2],[3]]);
  assert.equal(data.rows[0].items[0].image,'https://image.tmdb.org/t/p/w300/test.jpg');
  assert.equal(data.rows[0].items[0].genre,'Триллер');
  assert.equal((await fetch(base+'/msx/cinema/catalog',{method:'POST'})).status,405);
});

test('catalog drops unreasonably old snapshots and rate-limits retries after a TMDB outage',async()=>{
  const {createCinemaCatalog}=await import('./cinema.mjs');
  let time=Date.UTC(2026,11,10), fail=false, count=0;
  const fetcher=async()=>{ count++; if(fail) throw Error('secret error'); return Response.json({results:[item(1)]}); };
  const catalog=createCinemaCatalog('token',fetcher,()=>time);
  assert.equal((await catalog()).stale,false);
  fail=true;
  time+=6*60*SEP;
  assert.equal((await catalog()).stale,true);
  assert.equal((await catalog()).stale,true);
  assert.equal(count,6);
  time+=48*60*SEP;
  assert.equal(await catalog(),null);
  assert.equal(await catalog(),null);
  assert.equal(count,9);
});
