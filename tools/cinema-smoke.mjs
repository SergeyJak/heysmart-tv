import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createServer } from '../server.mjs';

let fail=false;
const server=createServer({PUBLIC_BASE_URL:'https://example.test',TMDB_READ_TOKEN:'dummy-token'},
  {cinemaFetch:async url=>{
    if(fail)return new Response(null,{status:503});
    const tv=url.includes('/tv/'), day=new Date().toISOString().slice(0,10);
    return Response.json({results:Array.from({length:7},(_,i)=>({id:i+1,
      ...(tv?{name:'Сериал '+(i+1),first_air_date:day}:{title:'Фильм '+(i+1),release_date:day}),
      vote_average:8.1,vote_count:20,overview:'Короткое описание.',genre_ids:[53]
    }))});
  }});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?
  {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {});
const page=await browser.newPage({viewport:{width:1280,height:720}});
const errors=[];
page.on('pageerror',err=>errors.push(err.message));
const active=()=>page.locator(':focus').textContent();
try{
  fail=true;
  // Simulate an interrupted request independently of the catalog's outage backoff.
  const interrupted=async route=>route.fulfill({status:503,body:'{}'});
  await page.route('**/msx/cinema/catalog',interrupted);
  await page.goto(origin+'/msx/cinema?from=msx');
  await page.locator('#retry:focus').waitFor();
  await page.unroute('**/msx/cinema/catalog',interrupted);
  fail=false;
  await page.keyboard.press('Enter');
  await page.locator('button.tile:focus').waitFor();
  assert.equal(await active(),'Фильм 1');
  for(let i=0;i<5;i++)await page.keyboard.press('ArrowRight');
  assert.equal(await active(),'Фильм 6');
  assert.ok(await page.locator('.row').first().evaluate(x=>x.scrollLeft)>0);
  assert.equal(await page.evaluate(()=>window.scrollX),0);
  await page.keyboard.press('ArrowDown');
  assert.equal(await active(),'Сериал 6');
  await page.keyboard.press('Enter');
  await page.locator('#close:focus').waitFor();
  assert.equal(await page.locator('#title').textContent(),'Сериал 6');
  assert.match(await page.locator('#meta').textContent(),/8,1/);
  await page.keyboard.press('Escape');
  await page.locator('#detail').waitFor({state:'hidden'});
  assert.equal(await active(),'Сериал 6');
  assert.equal(await page.getByText('Недавно вышло').count(),1);
  assert.equal(await page.locator('#credit img').evaluate(async img=>{await img.decode();return img.complete;}),true);
  assert.deepEqual(errors,[]);
  console.log('Cinema browser smoke passed: retry, arrows, shelf scrolling, details, Back and focus restoration.');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
