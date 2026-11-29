// Real Chromium DOM/keyboard smoke test with synthetic channels and no IPTV credentials.
// Server authentication and playback URL handling are covered separately by node --test.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {createServer} from '../server.mjs';

const server=createServer({PUBLIC_BASE_URL:'http://127.0.0.1:8080'});
server.listen(0,'127.0.0.1'); await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    HTMLMediaElement.prototype.play=function(){return Promise.resolve();};
    HTMLMediaElement.prototype.pause=function(){};
    HTMLMediaElement.prototype.load=function(){};
  });
  const channels=Array.from({length:500},(_,i)=>({id:String(i).padStart(32,'0'),number:i+1,name:'Channel '+(i+1),programme:{title:'Programme '+(i+1),description:'Detailed guide for channel '+(i+1),time:'09:00 – 10:00',progress:.5},next:[]}));
  const favorites=[];
  await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:{groups:[{id:'favorites',name:'Избранное',channels:favorites,art:'/msx/art/category-7.svg?v=2'},{name:'Cinema',channels,art:'/msx/art/category-0.svg?v=2'}]}}));
  await page.route('**/msx/web-tv/info/*',r=>{const c=channels.find(c=>c.id===r.request().url().split('/').pop());return r.fulfill({json:c});});
  await page.route('**/msx/web-tv/favorite/*',r=>{
    const c=channels.find(c=>c.id===r.request().url().split('/').pop());
    c.favorite=!c.favorite;
    if(c.favorite)favorites.unshift(c);else favorites.splice(favorites.indexOf(c),1);
    return r.fulfill({json:{favorite:c.favorite}});
  });
  let played;
  await page.route('**/msx/web-tv/play/*',r=>{played=r.request().url().split('/').pop();return r.fulfill({json:{url:base+'/sample.m3u8'}});});
  await page.route('**/sample.m3u8',r=>r.fulfill({body:'#EXTM3U',contentType:'application/vnd.apple.mpegurl'}));
  await page.goto(base+'/msx/web-tv');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  await page.locator('#guide .genre-art').waitFor({state:'visible'});
  for(let attempt=0;attempt<50;attempt++){
    if(await page.locator('#guide .genre-art').evaluate(el=>el.naturalWidth>0))break;
    await page.waitForTimeout(100);
  }
  assert.ok(await page.locator('#guide .genre-art').evaluate(el=>el.naturalWidth>0),'category artwork must load');
  assert.equal(await page.locator('.channel.active').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(22, 69, 63)');
  const assertLayout=async(expected)=>{
    const layout=await page.evaluate(()=>{
      const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
      const active=document.querySelector('.channel.active');
      return {list:rect(document.querySelector('#list')),layer:rect(document.querySelector('#rows')),row:rect(active),label:rect(active.querySelector('.name')),guide:rect(document.querySelector('#guide')),name:active.querySelector('.name').textContent};
    });
    assert.ok(layout.list.w>300,JSON.stringify(layout));
    assert.ok(Math.abs(layout.layer.w-layout.list.w)<2,JSON.stringify(layout));
    assert.ok(Math.abs(layout.row.w-layout.list.w)<2,JSON.stringify(layout));
    assert.ok(layout.label.w>180 && layout.row.h>35,JSON.stringify(layout));
    assert.ok(layout.guide.x>=layout.list.right && layout.guide.right<= (await page.viewportSize()).width,JSON.stringify(layout));
    assert.equal(layout.name,expected);
  };
  for(const size of [{width:1920,height:1080},{width:960,height:540},{width:1280,height:720}]){
    await page.setViewportSize(size);
    await page.waitForTimeout(100);
    await assertLayout('Избранное');
  }
  await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Избранное'}).waitFor();
  assert.equal(await page.locator('#counter').innerText(),'0 / 0');
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(100);
  await assertLayout('Cinema');
  await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Cinema'}).waitFor();
  const current=async()=>Number((await page.locator('#counter').innerText()).split(' / ')[0]);
  assert.equal(await current(),1);
  await assertLayout('Channel 1');
  assert.equal(await page.locator('.channel').count(),12);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(100);
  assert.equal(await current(),2);
  await page.keyboard.down('ArrowDown');
  for(let i=0;i<16;i++){await page.waitForTimeout(100);await page.keyboard.down('ArrowDown');}
  await page.keyboard.up('ArrowDown');
  await page.waitForTimeout(200);
  const stopped=await current();
  assert.ok(stopped>15&&stopped<40,'held key should accelerate, got '+stopped);
  await page.waitForTimeout(400);
  assert.equal(await current(),stopped,'release must stop selection');
  assert.equal(await page.locator('.channel').count(),12);
  assert.match(await page.locator('#guide').innerText(),new RegExp('Detailed guide for channel '+stopped));
  assert.equal(await page.locator('.guide-track div').evaluate(el=>el.style.width),'50%');
  await assertLayout('Channel '+stopped);
  await page.keyboard.press('Enter');
  await page.locator('#player').waitFor({state:'visible'});
  assert.equal(await page.locator('#video').evaluate(el=>getComputedStyle(el).objectFit),'fill');
  const bounds=await page.locator('#video').boundingBox();
  assert.equal(bounds.width,1280);
  assert.equal(bounds.height,720);
  assert.equal(played,channels[stopped-1].id);
  await page.locator('#playerbar').waitFor({state:'visible'});
  assert.equal(await page.locator('#player-title').textContent(),channels[stopped-1].name);
  assert.equal(await page.locator('#player-programme').textContent(),channels[stopped-1].programme.title);
  await page.locator('#playerbar').waitFor({state:'hidden',timeout:10000});
  const source=await page.locator('#video').getAttribute('src');
  await page.keyboard.press('ArrowDown');
  await page.locator('#player-info').waitFor({state:'visible'});
  assert.equal(await page.locator('#info-close').count(),0);
  const infoBounds=await page.locator('#player-info').boundingBox();
  const viewport=page.viewportSize();
  assert.equal(infoBounds.x,0);
  assert.equal(infoBounds.width,viewport.width);
  assert.equal(Math.round(infoBounds.y+infoBounds.height),viewport.height);
  assert.equal(await page.locator('#player-info').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(9, 13, 21, 0.2)');
  assert.equal(await page.locator('#player-info').evaluate(el=>getComputedStyle(el).opacity),'1');

  assert.equal(await page.locator('#info-channel').textContent(),channels[stopped-1].name);
  assert.equal(await page.locator('#info-programme').textContent(),channels[stopped-1].programme.title);
  assert.match(await page.locator('#info-description').innerText(),new RegExp('Detailed guide for channel '+stopped));
  await page.keyboard.press('Enter');
  await page.locator('#info-favorite[aria-pressed="true"]:not([disabled])').waitFor({state:'visible'});
  assert.equal(await page.locator('#video').getAttribute('src'),source);
  await page.keyboard.press('Escape');
  await page.locator('#player-info').waitFor({state:'hidden'});
  assert.equal(await page.locator('#player').isVisible(),true);
  await page.keyboard.press('Enter');
  await page.locator('#browser').waitFor({state:'visible'});
  assert.equal(await current(),stopped);
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);
  await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Избранное'}).waitFor();
  assert.equal(await page.locator('#counter').innerText(),'1 / 1');
  await page.keyboard.press('Enter');
  await page.locator('#player').waitFor({state:'visible'});
  await page.keyboard.press('ArrowDown');
  await page.locator('#player-info').waitFor({state:'visible'});
  await page.keyboard.press('Enter');
  await page.locator('#info-favorite[aria-pressed="false"]:not([disabled])').waitFor({state:'visible'});
  await page.keyboard.press('ArrowUp');
  await page.locator('#player-info').waitFor({state:'hidden'});
  await page.keyboard.press('Enter');
  await page.locator('#browser').waitFor({state:'visible'});
  assert.equal(await page.locator('#counter').innerText(),'0 / 0');
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  assert.equal(await page.locator('#exit-msx').isVisible(),false);
  await page.goto(base+'/msx/home.json');
  await page.goto(base+'/msx/web-tv?from=msx');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  assert.equal(await page.locator('#exit-msx').isVisible(),true);
  await page.keyboard.press('Escape');
  await page.waitForURL(base+'/msx/home.json');
  assert.deepEqual(errors,[]);
  console.log('Chromium: virtual rows, single-step, held acceleration, release, EPG, play and return passed');
}finally{
  await browser.close();
  await new Promise(r=>server.close(r));
}
