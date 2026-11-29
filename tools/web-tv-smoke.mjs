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
  const channels=Array.from({length:500},(_,i)=>({id:String(i).padStart(32,'0'),number:i+1,name:i===499?'AAA Channel 500':'Channel '+(i+1),programme:{title:'Programme '+(i+1),description:'Detailed guide for channel '+(i+1),time:'09:00 – 10:00',progress:.5},next:[]}));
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
  // Keep the initial catalog response pending to catch a password flash deterministically.
  const startup=await browser.newPage({viewport:{width:1280,height:720}});
  let releaseCatalog;
  const pendingCatalog=new Promise(resolve=>{releaseCatalog=resolve;});
  let requests=0;
  await startup.route('**/msx/web-tv/catalog',async r=>{
    requests++;
    if(requests===1){await pendingCatalog;return r.fulfill({json:{groups:[{name:'Cinema',channels}]}});}
    if(requests===2)return r.fulfill({status:503,json:{error:'Unavailable'}});
    if(requests===3)return r.fulfill({status:401,json:{error:'Login required'}});
    return r.fulfill({json:{groups:[{name:'Cinema',channels}]}});
  });
  await startup.route('**/msx/access',r=>r.fulfill({json:{response:{status:200}}}));
  try {
    await startup.goto(base+'/msx/web-tv');
    await startup.locator('#loading').waitFor({state:'visible'});
    assert.equal(await startup.locator('#login').isVisible(),false);
    assert.equal(await startup.locator('#code').isVisible(),false);
    await startup.keyboard.press('ArrowDown');
    assert.equal(await startup.locator('#login').isVisible(),false);
    releaseCatalog();
    await startup.getByRole('heading',{name:'Категории',exact:true}).waitFor();
    assert.equal(await startup.locator('#login').isVisible(),false);
    assert.equal(await startup.locator('#loading').isVisible(),false);
    await startup.reload();
    await startup.locator('#loading-retry').waitFor({state:'visible'});
    assert.equal(await startup.locator('#login').isVisible(),false);
    await startup.keyboard.press('Enter');
    await startup.locator('#code').waitFor({state:'visible'});
    assert.equal(await startup.locator('#loading').isVisible(),false);
    await startup.locator('#code').fill('111111111111');
    await startup.locator('#login-form button').click();
    await startup.getByRole('heading',{name:'Категории',exact:true}).waitFor();
    assert.equal(await startup.locator('#login').isVisible(),false);
  } finally {releaseCatalog();await startup.close();}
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
  assert.equal(await page.locator('#sort-controls').isVisible(),true);
  assert.equal(await page.locator('#sort-recent').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#sort-recent').evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
  assert.equal(await page.locator('#sort-alpha').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('ArrowDown');
  await assertLayout('AAA Channel 500');
  await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
  assert.equal(await page.locator('#sort-number').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('ArrowDown');
  await assertLayout('Channel 1');
  await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#sort-recent').getAttribute('aria-pressed'),'true');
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
  assert.equal(await current(),1);
  await assertLayout('★ Channel '+stopped);
  // Switch to numbers, where the watched channel returns to its original number.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');
  await assertLayout('Channel 1');
  await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');
  await assertLayout('★ Channel '+stopped);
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
  assert.equal(await page.locator('#exit-msx').count(),0);
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#search-open').evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#reload').count(),0);
  assert.equal(await page.locator('#search-open').evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#browser').evaluate(el=>el.classList.contains('header-focused')),false);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.locator('#search-screen').waitFor({state:'visible'});
  assert.equal(await page.locator('#search-keys .key-active').innerText(),'Й');
  const activeKey=page.locator('#search-keys .key-active');
  const moveToKey=async value=>{
    const target=page.locator('#search-keys button[data-key="'+value+'"]');
    const row=Number(await target.getAttribute('data-row')), col=Number(await target.getAttribute('data-col'));
    let current=Number(await activeKey.getAttribute('data-row'));
    for(let i=0;i<Math.abs(row-current);i++)await page.keyboard.press(row>current?'ArrowDown':'ArrowUp');
    current=Number(await activeKey.getAttribute('data-col'));
    for(let i=0;i<Math.abs(col-current);i++)await page.keyboard.press(col>current?'ArrowRight':'ArrowLeft');
    assert.equal(await activeKey.getAttribute('data-key'),value);
  };
  const assertKeyboard=async expected=>{
    const rows=await page.locator('#search-keys .keyboard-row:not(.keyboard-actions)').evaluateAll(els=>els.map(el=>Array.from(el.querySelectorAll('button')).map(b=>b.textContent).join('')));
    assert.deepEqual(rows,expected);
    const layout=await page.locator('#search-keys').evaluate(el=>{
      const parent=el.getBoundingClientRect();
      return Array.from(el.querySelectorAll('.keyboard-row:not(.keyboard-actions)')).map(row=>{
        const rects=Array.from(row.querySelectorAll('button')).map(b=>b.getBoundingClientRect());
        return {widths:rects.map(r=>r.width),heights:rects.map(r=>r.height),left:rects[0].left-parent.left,right:parent.right-rects[rects.length-1].right};
      });
    });
    const width=layout[0].widths[0],height=layout[0].heights[0];
    for(const row of layout){
      assert.ok(row.left>=-1&&row.right>=-1&&Math.abs(row.left-row.right)<2);
      assert.ok(row.widths.every(w=>Math.abs(w-width)<1)&&row.heights.every(h=>Math.abs(h-height)<1));
    }
  };
  await assertKeyboard(['ЙЦУКЕНГШЩЗХЪ','ФЫВАПРОЛДЖЭ','ЯЧСМИТЬБЮЁ']);
  await moveToKey('Ё');await page.keyboard.press('Enter');
  assert.equal(await page.locator('#search-query').innerText(),'Ё');
  await moveToKey('delete');await page.keyboard.press('Enter');
  assert.equal(await page.locator('#search-query').innerText(),'Введите название канала');
  await moveToKey('language');await page.keyboard.press('Enter');
  assert.equal(await activeKey.innerText(),'Q');
  await assertKeyboard(['QWERTYUIOP','ASDFGHJKL','ZXCVBNM']);
  await moveToKey('language');await page.keyboard.press('Enter');
  await assertKeyboard(['12345','67890','-+._']);
  await moveToKey('1');await page.keyboard.press('Enter');
  assert.equal(await page.locator('#search-query').innerText(),'1');
  await moveToKey('clear');await page.keyboard.press('Enter');
  await moveToKey('language');await page.keyboard.press('Enter');
  await moveToKey('language');await page.keyboard.press('Enter');
  for(const letter of ['C','H','A']){await moveToKey(letter);await page.keyboard.press('Enter');}
  assert.equal(await page.locator('#search-query').innerText(),'CHA');
  assert.equal(await page.locator('#search-count').innerText(),'500 каналов');
  await moveToKey('results');await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Поиск: CHA'}).waitFor();
  assert.equal(await page.locator('#counter').innerText(),'1 / 500');
  assert.equal(await page.locator('.channel').count(),12);
  await page.keyboard.press('Enter');
  await page.locator('#player').waitFor({state:'visible'});
  assert.equal(played,channels[stopped-1].id);
  await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Поиск: CHA'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#search-screen').waitFor({state:'visible'});
  assert.equal(await page.locator('#search-query').innerText(),'CHA');
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  await page.goto(base+'/msx/home.json');
  const launcher=await(await page.request.get(base+'/msx/home.json')).json();
  assert.deepEqual(launcher.pages[0].items.map(i=>i.id),['tv','filmix']);
  const action=launcher.pages[0].items.find(i=>i.id==='tv').action;
  assert.ok(action.startsWith('link:'));
  const launch=new URL(action.slice(5));
  await page.goto(base+launch.pathname+launch.search);
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  assert.equal(await page.locator('#exit-msx').count(),0);
  assert.equal(await page.locator('header button:visible').count(),1);
  assert.equal(await page.locator('#search-open svg').count(),1);
  await page.keyboard.press('Escape');
  await page.waitForURL(base+'/msx/home.json');
  assert.deepEqual(errors,[]);
  console.log('Chromium: virtual rows, single-step, held acceleration, release, EPG, play and return passed');
}finally{
  await browser.close();
  await new Promise(r=>server.close(r));
}
