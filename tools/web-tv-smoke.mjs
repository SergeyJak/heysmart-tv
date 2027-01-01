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

async function compatibilityPage(check) {
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  page.setDefaultTimeout(4000);
  const channel={id:'1'.repeat(32),number:1,name:'Test Channel',programme:null,next:[],favorite:false};
  const catalog={groups:[{id:'favorites',name:'Избранное',channels:[]},{name:'Cinema',channels:[channel]}]};
  await page.route('**/msx/web-tv/play/*',r=>r.fulfill({json:{url:base+'/sample.m3u8'}}));
  await page.route('**/msx/web-tv/info/*',r=>r.fulfill({json:channel}));
  await page.route('**/msx/web-tv/favorite/*',r=>r.fulfill({json:{favorite:true}}));
  const openPlayer=async()=>{
    await page.locator('#list .name').filter({hasText:/^Cinema$/}).click();
    await page.locator('#list .name').filter({hasText:/^Test Channel$/}).click();
    await page.locator('#player').waitFor({state:'visible'});
  };
  try { await check(page,catalog,openPlayer); }
  finally { await page.close(); }
}

async function stubMedia(page, failFirst=false) {
  await page.addInitScript(failFirst=>{
    let attempts=0;
    const proto=HTMLMediaElement.prototype;
    Object.defineProperty(proto,'src',{
      get(){return this.getAttribute('data-test-src')||'';},
      set(value){this.setAttribute('data-test-src',value);},
    });
    Object.defineProperty(proto,'currentTime',{writable:true,value:0});
    Object.defineProperty(proto,'paused',{get(){return !this.testMediaPlaying;}});
    proto.removeAttribute=function(name){
      Element.prototype.removeAttribute.call(this,name==='src'?'data-test-src':name);
    };
    proto.play=function(){
      this.testActiveSrc=this.src;
      this.testPlayCalls=(this.testPlayCalls||0)+1;
      if(++attempts===1&&failFirst)return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
      this.testMediaPlaying=true;
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    proto.pause=function(){this.testMediaPlaying=false;this.dispatchEvent(new Event('pause'));};
    proto.load=function(){this.currentTime=0;this.testActiveSrc=this.src;};
  },failFirst);
}

async function checkLegacyWebApi() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    await page.addInitScript(()=>{
      window.fetch=undefined;
      Array.prototype.find=undefined;
      Array.prototype.findIndex=undefined;
    });
    let loggedIn=false;
    await page.route('**/msx/web-tv/catalog',r=>loggedIn
      ? r.fulfill({json:catalog})
      : r.fulfill({status:401,json:{error:'Login required'}}));
    await page.route('**/msx/access',r=>{
      assert.deepEqual(r.request().postDataJSON(),{code:'111111111111'});
      loggedIn=true;
      return r.fulfill({json:{response:{status:200}}});
    });
    await page.goto(base+'/msx/web-tv');
    await page.locator('#code').waitFor({state:'visible'});
    await page.keyboard.type('111111111111');
    await page.keyboard.press('Enter');
    await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
    await openPlayer();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('#info-favorite[aria-pressed="true"]').waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await page.locator('#list .channel.active .overlay-channel-name').filter({hasText:/Test Channel/}).waitFor({state:'visible'});
  });
}

function lgBack(page) {
  return page.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{
    keyCode:461,which:461,bubbles:true,cancelable:true
  })));
}

async function checkHistoryBack() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/home.json');
    const entry=base+'/msx/web-tv?from=msx';
    await page.goto(entry);
    await openPlayer();
    await page.keyboard.press('ArrowDown');
    await page.locator('#player-info').waitFor({state:'visible'});
    const systemBack=()=>page.evaluate(()=>window.history.back());
    await systemBack();
    await page.locator('#player-info').waitFor({state:'hidden'});
    assert.equal(await page.locator('#player').isVisible(),true);
    await lgBack(page);
    await page.locator('#list .channel.active').getByText('Test Channel',{exact:true}).waitFor();
    await page.keyboard.press('Enter');
    await page.locator('#player').waitFor({state:'visible'});
    await systemBack();
    await page.locator('#list .channel.active').getByText('Test Channel',{exact:true}).waitFor();
    await systemBack();
    await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
    assert.equal(await page.locator('#exit-msx').count(),0);
    await systemBack();
    await page.waitForURL(base+'/msx/home.json');
  });
}

async function checkPlaybackRecovery() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page,true);
    await page.clock.install();
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    let releaseFavorite;
    const pendingFavorite=new Promise(resolve=>{releaseFavorite=resolve;});
    await page.route('**/msx/web-tv/favorite/*',async r=>{
      await pendingFavorite;
      return r.fulfill({status:503,json:{error:'Unavailable'}});
    });
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const retry=page.locator('#play-retry');
    const video=page.locator('#video');
    const activeSource=()=>video.evaluate(el=>el.testActiveSrc);
    await retry.waitFor();
    assert.equal(await activeSource(),'');
    assert.equal(await retry.evaluate(button=>button===document.activeElement),true);
    await page.keyboard.press('Enter');
    await retry.waitFor({state:'hidden'});
    assert.equal(await page.locator('#player').isVisible(),true);
    // A live playlist can assign a start offset before it can play.
    await video.evaluate(el=>{el.currentTime=20;el.dispatchEvent(new Event('timeupdate'));});
    await page.clock.fastForward(40000);
    assert.equal(await retry.isVisible(),false);
    assert.equal(await activeSource(),base+'/sample.m3u8');
    await page.clock.fastForward(21000);
    await retry.waitFor();
    assert.equal(await activeSource(),'');
    await page.keyboard.press('Enter');
    await retry.waitFor({state:'hidden'});
    assert.equal(await activeSource(),base+'/sample.m3u8');
    await page.clock.fastForward(25000);
    assert.equal(await retry.isVisible(),false);
    await video.evaluate(el=>el.dispatchEvent(new Event('playing')));
    await page.locator('#video').evaluate(video=>{
      video.currentTime=1;
      video.dispatchEvent(new Event('timeupdate'));
    });
    await page.clock.fastForward(5000);
    assert.equal(await retry.isVisible(),false);
    await page.keyboard.press('ArrowDown');
    const favoriteRequest=page.waitForRequest(r=>r.url().includes('/msx/web-tv/favorite/'));
    await page.keyboard.press('Enter');
    await favoriteRequest;
    await page.clock.fastForward(9000);
    await retry.waitFor();
    const status=page.locator('#status');
    assert.equal(await activeSource(),'');
    const timeoutMessage=await status.textContent();
    assert.match(timeoutMessage,/Поток не отвечает/);
    const favoriteResponse=page.waitForResponse(r=>r.url().includes('/msx/web-tv/favorite/'));
    releaseFavorite();
    await (await favoriteResponse).finished();
    await page.waitForTimeout(100);
    assert.equal(await status.textContent(),timeoutMessage);
    await page.locator('#video').evaluate(video=>{
      video.currentTime=2;
      video.dispatchEvent(new Event('timeupdate'));
    });
    assert.equal(await retry.isVisible(),true);
    assert.equal(await retry.evaluate(button=>button===document.activeElement),true);
    await page.keyboard.press('Enter');
    await retry.waitFor({state:'hidden'});
    assert.equal(await page.locator('#player').isVisible(),true);
    await page.keyboard.press('Escape');
    await page.locator('#list .channel.active').getByText('Test Channel',{exact:true}).waitFor();
    await page.clock.fastForward(15000);
    assert.equal(await page.locator('#status').textContent(),'');
  });
}

async function checkLiveEpg() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    const start=Date.UTC(2026,11,22,12,0);
    page.setDefaultTimeout(9000);
    // Keep browser timers and XHR on real time; move only the client's wall clock.
    await page.addInitScript(start=>{
      const realNow=Date.now.bind(Date);
      let offset=start-realNow();
      Date.now=()=>realNow()+offset;
      window.advanceGuideClock=ms=>{offset+=ms;};
    },start);
    let count=0, failed=false, releaseDelayed;
    const delayed=new Promise(resolve=>{releaseDelayed=resolve;});
    const channel=catalog.groups[1].channels[0];
    const p=(title,from,to,description)=>({title,time:title+' time',start:start+from,stop:start+to,description,progress:0});
    channel.programme=p('Old show',-60000,60000,'Old description');
    channel.next=[p('New show',60000,240000,'New description'),p('Later',240000,1200000,'Later description')];
    catalog.guideUpdatedAt=start;channel.guideUpdatedAt=start;
    catalog.groups[1].channels.unshift({id:'2'.repeat(32),number:0,name:'Another channel',programme:null,next:[]});
    await page.route('**/msx/web-tv/catalog',async r=>{
      count++;
      if(count===1)return r.fulfill({json:catalog});
      if(count===2){failed=true;return r.fulfill({status:503,json:{error:'Unavailable'}});}
      if(count===3)return r.fulfill({json:{guideAvailable:false,groups:[catalog.groups[0],{...catalog.groups[1],channels:[{...channel,guideAvailable:false,programme:null,next:[]}]}]}});
      await delayed;
      // This snapshot was generated before the clock advanced during the request.
      return r.fulfill({json:{guideUpdatedAt:start+935000,groups:[catalog.groups[0],{...catalog.groups[1],channels:[{...channel,guideUpdatedAt:start+935000,programme:p('Outdated snapshot',900000,950000,'Old'),next:[p('Corrected',950000,1800000,'Updated description')]}]}]}});
    });
    await page.goto(base+'/msx/web-tv');
    await page.locator('#list .name').filter({hasText:/^Cinema$/}).click();
    await page.keyboard.press('ArrowDown');
    await page.locator('#guide .programme-title').getByText('Old show',{exact:true}).waitFor();
    await page.evaluate(()=>window.advanceGuideClock(65000));
    await page.locator('#guide .programme-title').getByText('New show',{exact:true}).waitFor();
    assert.equal(await page.locator('#guide .description').innerText(),'New description');
    assert.equal(await page.locator('#list .channel.active .sub').innerText(),'New show');
    assert.equal(await page.locator('#guide .upcoming').count(),1);
    assert.equal(count,1,'local programme boundary must not make a network request');
    const refresh=page.waitForResponse(r=>r.url().endsWith('/msx/web-tv/catalog'));
    await page.evaluate(()=>window.advanceGuideClock(250000));
    await (await refresh).finished();
    await page.waitForTimeout(100);
    assert.equal(failed,true,'background refresh should have run');
    assert.equal(await page.locator('#guide .programme-title').innerText(),'Later');
    const recovered=page.waitForResponse(r=>r.url().endsWith('/msx/web-tv/catalog')&&r.status()===200);
    await page.evaluate(()=>window.advanceGuideClock(310000));
    await (await recovered).finished();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#guide .programme-title').innerText(),'Later','index read failure must preserve cached schedule');
    const nextRefresh=page.waitForRequest(r=>r.url().endsWith('/msx/web-tv/catalog'));
    await page.evaluate(()=>window.advanceGuideClock(310000));
    await nextRefresh;
    await page.evaluate(()=>window.advanceGuideClock(60000));releaseDelayed();
    await page.locator('#guide .programme-title').getByText('Corrected',{exact:true}).waitFor();
    assert.equal(await page.locator('#guide .description').innerText(),'Updated description');
    assert.equal(await page.locator('#counter').innerText(),'2 / 2');
    assert.equal(count,4);
  });
}

async function checkPlaybackLiveEpg() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    const start=Date.UTC(2026,11,22,12,0);
    await page.clock.install({time:new Date(start)});
    await page.clock.pauseAt(new Date(start+1000));
    const channel=catalog.groups[1].channels[0];
    channel.programme={title:'Old',time:'12:00',start:start-60000,stop:start+10000,description:'Old',progress:0};
    channel.next=[{title:'New',time:'12:01',start:start+10000,stop:start+60*60000,description:'New'}];
    let plays=0;
    await page.route('**/msx/web-tv/play/*',r=>{plays++;return r.fulfill({json:{url:base+'/sample.m3u8'}});});
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const video=page.locator('#video');
    await page.keyboard.press('ArrowDown');
    await page.locator('#info-programme').getByText('Old',{exact:true}).waitFor();
    await page.clock.runFor(15000);
    await page.locator('#info-programme').getByText('New',{exact:true}).waitFor();
    assert.equal(await page.locator('#info-description').textContent(),'New');
    assert.equal(await video.evaluate(el=>el.testActiveSrc),base+'/sample.m3u8');
    assert.equal(plays,1);
    assert.equal(await page.locator('#player-info').isVisible(),true);
    await page.keyboard.press('Escape');
    await page.locator('#player-info').waitFor({state:'hidden'});
    await page.keyboard.press('Enter');
    await page.locator('#browser.player-overlay').waitFor({state:'visible'});
    await page.locator('#list .channel.active .timeline .current').getByText('New',{exact:true}).waitFor();
    assert.equal(await page.locator('#player').isVisible(),true);
    assert.equal(plays,1);
    await page.keyboard.press('Escape');
    await page.locator('#browser').waitFor({state:'hidden'});
  });
}

async function checkTvResume() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    let plays=0;
    await page.route('**/msx/web-tv/play/*',r=>{plays++;return r.fulfill({json:{url:base+'/sample.m3u8'}});});
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const active=page.locator('#list .channel.active .name');
    await page.keyboard.press('ArrowDown');
    await page.locator('#player-info').waitFor({state:'visible'});
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{configurable:true,value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('#browser').waitFor({state:'visible'});
    assert.equal(await active.innerText(),'Test Channel');
    assert.equal(await page.locator('#video').evaluate(el=>el.src),'');
    assert.equal(await page.locator('#player-info').isVisible(),false);
    assert.equal(plays,1);
    await page.keyboard.press('Enter');
    await page.locator('#player').waitFor({state:'visible'});
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await page.locator('#browser').waitFor({state:'visible'});
    assert.equal(await active.innerText(),'Test Channel');
    assert.equal(plays,2);
    await page.keyboard.press('Enter');
    await page.locator('#player').waitFor({state:'visible'});
    await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));});
    assert.equal(await page.locator('#player').isVisible(),true,'brief blur must not interrupt playback');
    await page.clock.install();
    await page.locator('#video').evaluate(video=>{
      video.dispatchEvent(new Event('playing'));
      video.currentTime=1;video.dispatchEvent(new Event('timeupdate'));video.pause();
      window.dispatchEvent(new Event('blur'));
    });
    await page.clock.fastForward(16000);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    assert.equal(await page.locator('#player').isVisible(),true,'intentionally paused video stays paused on focus-only resume');
    await page.locator('#video').evaluate(video=>{
      video.play();window.dispatchEvent(new Event('blur'));
    });
    await page.clock.fastForward(9000);
    await page.locator('#video').evaluate(video=>{
      video.currentTime=2;video.dispatchEvent(new Event('timeupdate'));
    });
    await page.clock.fastForward(11000);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.locator('#browser').waitFor({state:'visible'});
    assert.equal(await active.innerText(),'Test Channel');
    assert.equal(plays,3);
  });
}

async function checkPendingPlayOnHide() {
  await compatibilityPage(async(page,catalog)=>{
    await stubMedia(page);
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route('**/msx/web-tv/play/*',async r=>{await pending;return r.fulfill({json:{url:base+'/sample.m3u8'}});});
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/web-tv');
    await page.locator('#list .name').filter({hasText:/^Cinema$/}).click();
    const requested=page.waitForRequest(r=>r.url().includes('/msx/web-tv/play/'));
    await page.keyboard.press('Enter');await requested;
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const responded=page.waitForResponse(r=>r.url().includes('/msx/web-tv/play/'));
    release();await (await responded).finished();
    await page.waitForTimeout(100);
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.locator('#browser').isVisible(),true);
    assert.equal(await page.locator('#video').evaluate(el=>el.src),'');
    assert.equal(await page.locator('#status').textContent(),'');
  });
}

async function checkAutomaticRetry() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    let playRequests=0;
    await page.route('**/msx/web-tv/play/*',r=>{playRequests++;return r.fulfill({json:{url:base+'/sample.m3u8'}});});
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now()+1000));
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const retry=page.locator('#play-retry'), video=page.locator('#video');
    const plays=()=>video.evaluate(el=>el.testPlayCalls);
    const fail=()=>video.evaluate(el=>{
      Object.defineProperty(el,'error',{configurable:true,value:{code:2}});
      el.dispatchEvent(new Event('error'));
    });
    await video.evaluate(el=>{
      el.dispatchEvent(new Event('playing'));
      el.currentTime=1;el.dispatchEvent(new Event('timeupdate'));
    });
    await page.clock.runFor(12000);
    assert.equal(await retry.innerText(),'Повторить (3)');
    await page.clock.runFor(1000);
    assert.equal(await retry.innerText(),'Повторить (2)');
    await page.clock.runFor(1000);
    assert.equal(await retry.innerText(),'Повторить (1)');
    await page.clock.runFor(999);
    assert.equal(await plays(),1);
    await page.clock.runFor(1);
    assert.equal(await plays(),2);
    assert.equal(await retry.isVisible(),false);
    assert.equal(await video.evaluate(el=>el.testActiveSrc),base+'/sample.m3u8');
    assert.equal(playRequests,1,'retry uses existing stream URL, no second play API request');

    await fail();assert.equal(await retry.innerText(),'Повторить (3)');
    await page.clock.runFor(1000);
    await page.keyboard.press('Enter');
    assert.equal(await plays(),3);
    await page.clock.runFor(3000);
    assert.equal(await plays(),3,'manual retry cancels the previous auto deadline');

    // Three consecutive retries without progress are bounded.
    for(let i=0;i<3;i++){await fail();await page.clock.runFor(3000);}
    assert.equal(await plays(),6);
    await fail();assert.equal(await retry.innerText(),'Повторить');
    await page.clock.runFor(10000);assert.equal(await plays(),6);
    await page.keyboard.press('Enter');assert.equal(await plays(),7);

    await fail();assert.equal(await retry.innerText(),'Повторить (3)');
    await page.keyboard.press('Escape');
    await page.clock.runFor(3000);
    assert.equal(await plays(),7);
    assert.equal(await page.locator('#browser').isVisible(),true);

    await page.keyboard.press('Enter');await page.locator('#player').waitFor({state:'visible'});
    await fail();
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(5000);
    assert.equal(await plays(),8,'hidden TV must not retry');
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await page.locator('#browser').isVisible(),true);
    assert.equal(await video.evaluate(el=>el.src),'');

    await page.keyboard.press('Enter');await page.locator('#player').waitFor({state:'visible'});
    await fail();assert.equal(await plays(),9);
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await page.clock.runFor(5000);
    assert.equal(await plays(),9,'focus-only standby must not restart player in background');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    assert.equal(await retry.innerText(),'Повторить (3)');
    await page.clock.runFor(3000);assert.equal(await plays(),10);

    await fail();
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await page.clock.runFor(16000);
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    assert.equal(await plays(),10);
    assert.equal(await page.locator('#browser').isVisible(),true,'long focus-only resume returns to list');
  });
}


async function checkLiveChannelOverlay() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    const start=Date.UTC(2027,0,1,7,0),now=start+15*60000;
    await page.addInitScript(now=>{Date.now=()=>now;},now);
    const p=(title,from,to,description)=>({title,start:start+from*60000,stop:start+to*60000,
      time:'fixture time',description,progress:0});
    const first=catalog.groups[1].channels[0];
    first.programme=p('First programme',-15,30,'DO NOT SHOW DESCRIPTION');
    first.next=[p('Next film 1',30,60,'DO NOT SHOW UPCOMING DESCRIPTION'),
      p('Next film 2',60,120),p('Next film 3',120,180),p('Next film 4',180,210)];
    const second={id:'2'.repeat(32),number:2,name:'Second Channel',
      programme:p('Second programme',5,45),next:[p('Second next',45,90,'DO NOT SHOW UPCOMING DESCRIPTION')]};
    catalog.groups[1].channels.push(second);
    // Synthetic channels populate the visible rows; the preview has no real channels or stream data.
    for(let i=3;i<=8;i++){
      catalog.groups[1].channels.push({id:String(i).repeat(32),number:i,name:
        ['Киноклассика','Путешествия','Документальное','Музыка','Семейный','Культура'][i-3],
        programme:p(['Утренний эфир','Города мира','Дикая природа','Концерт','Приключения','Истории искусства'][i-3],-10,30+i*3),
        next:[p('Следующая программа',30+i*3,90+i*3),p('Вечернее кино',90+i*3,180)]});
    }
    let catalogRequests=0,infoRequests=0;
    await page.route('**/msx/web-tv/catalog',r=>{catalogRequests++;return r.fulfill({json:catalog});});
    await page.route('**/msx/web-tv/info/*',r=>{infoRequests++;return r.fulfill({json:first});});
    let release,hold=false;
    const requests=[];
    await page.route('**/msx/web-tv/play/*',async r=>{
      const id=r.request().url().split('/').pop();requests.push(id);
      if(hold)await new Promise(resolve=>{release=resolve;});
      return r.fulfill({json:{url:base+'/'+id+'.m3u8'}});
    });
    try {
      await page.goto(base+'/msx/web-tv');
      await openPlayer();
      const overlay=page.locator('#browser.player-overlay'), video=page.locator('#video');
      const active=page.locator('#list .channel.active');
      const state=()=>video.evaluate(el=>({src:el.src,plays:el.testPlayCalls,paused:el.paused,time:el.currentTime}));
      await video.evaluate(el=>{el.dispatchEvent(new Event('playing'));el.currentTime=20;el.dispatchEvent(new Event('timeupdate'));});
      const before=await state();
      const playerControls=await video.evaluate(el=>el.controls);
      assert.equal(playerControls,true,'native controls available during ordinary playback');
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'visible'});
      assert.equal(await page.locator('#player').isVisible(),true,'OK may not exit playback');
      assert.equal(await video.evaluate(el=>el.controls),false,'native controls may not obscure the guide or capture remote focus');
      assert.deepEqual(await state(),before,'opening overlay must not pause, load, or restart');
      assert.deepEqual(requests,[first.id]);
      assert.equal(await active.locator('.overlay-channel-name').innerText(),'Test Channel');
      const timeline=active.locator('.timeline');
      await timeline.waitFor({state:'visible'});
      assert.deepEqual(await timeline.locator('.programme-cell:visible').allTextContents(),
        ['First programme','Next film 1','Next film 2','Next film 3']);
      assert.equal(await timeline.locator('.current').innerText(),'First programme');
      assert.notEqual(await timeline.locator('.current').evaluate(el=>getComputedStyle(el).backgroundColor),
        await timeline.locator('.programme-cell:visible').nth(1).evaluate(el=>getComputedStyle(el).backgroundColor));
      assert.equal(await active.locator('.sub').isVisible(),false,'overlay has one programme timeline, no duplicate title');
      assert.equal(await active.locator('.track').isVisible(),false);
      assert.doesNotMatch(await overlay.innerText(),/DO NOT SHOW|Next film 4/);
      const positions=await timeline.locator('.programme-cell:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width};}));
      assert.ok(positions.every((p,i)=>p.w>60&&(!i||p.x>positions[i-1].x&&Math.abs(p.y-positions[0].y)<1)),'timeline is one legible horizontal strip');
      const axis=page.locator('#overlay-axis-ticks');
      assert.deepEqual(await axis.locator('.axis-tick').allTextContents(),['09:00','09:30','10:00','10:30','11:00','11:30','12:00']);
      const axisBounds=await axis.boundingBox(), timelineBounds=await timeline.boundingBox();
      assert.ok(Math.abs(axisBounds.x-timelineBounds.x)<2&&Math.abs(axisBounds.width-timelineBounds.width)<2,'programme grid shares one time axis');
      const near=(a,b)=>assert.ok(Math.abs(a-b)<3,JSON.stringify({a,b}));
      near(positions[0].x,axisBounds.x);
      near(positions[0].w,axisBounds.width/6);
      near(positions[1].x,axisBounds.x+axisBounds.width/6);
      near(positions[1].w,axisBounds.width/6);
      near(positions[2].w,positions[1].w*2);
      assert.equal(await page.locator('#overlay-axis-now .now-label').innerText(),'Сейчас');
      const marker=await page.locator('#overlay-now-line').boundingBox();
      const headerMarker=await page.locator('#overlay-axis-now').boundingBox();
      near(marker.x,axisBounds.x+axisBounds.width/12);
      near(marker.x,headerMarker.x);
      assert.ok(marker.height>timelineBounds.height*3,'single current-time marker spans rows');
      const secondRow=page.locator('#list .channel').filter({has:page.locator('.overlay-channel-name',{hasText:'Second Channel'})});
      const secondCells=await secondRow.locator('.timeline .programme-cell:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,w:r.width};}));
      near(secondCells[0].x,axisBounds.x+axisBounds.width*5/180);
      near(secondCells[0].w,axisBounds.width*40/180);
      near(secondCells[1].x,axisBounds.x+axisBounds.width*45/180);
      assert.equal(await active.getAttribute('aria-current'),'true');
      const alpha=await overlay.evaluate(el=>getComputedStyle(el).backgroundColor);
      assert.match(alpha,/^rgba\(.+, 0\.\d+\)$/);
      const assertFullScreen=async()=>{
        const bounds=await overlay.boundingBox(), viewport=page.viewportSize();
        near(bounds.x,0);near(bounds.y,0);
        near(bounds.width,viewport.width);near(bounds.height,viewport.height);
        const columns=await overlay.locator('.columns').boundingBox();
        const footer=await page.locator('#overlay-hint').boundingBox();
        assert.ok(columns.width>=viewport.width*.94,'grid uses the full screen width with only safe margins');
        assert.ok(columns.height>=viewport.height*.75,'grid uses available screen height');
        assert.ok(footer.y+footer.height<=viewport.height+1,'remote hints stay inside safe viewport');
        near((await page.locator('#overlay-axis-ticks').boundingBox()).x,(await timeline.boundingBox()).x);
        assert.equal(await video.isVisible(),true,'live video stays visible beneath the translucent guide');
        assert.deepEqual(await state(),before,'resizing the overlay must not interrupt playback');
      };
      await assertFullScreen();
      await page.setViewportSize({width:720,height:960});
      await assertFullScreen();
      await page.setViewportSize({width:1280,height:720});
      await assertFullScreen();
      if(process.env.TV_OVERLAY_SCREENSHOT_PATH){
        // Stub video is intentionally synthetic: this proves the live UI composition without sharing TV content.
        await video.evaluate(el=>{
          el.style.opacity='0';
          document.getElementById('player').style.background='radial-gradient(ellipse at 75% 22%, #fcdfab 0%, transparent 28%), linear-gradient(152deg, transparent 53%, #124b58 53.1%, #143b46 70%, transparent 70.1%), linear-gradient(25deg,#142c40 15%,#4a7882 35%,#b5d4cb 59%,#638eac 90%)';
        });
        await page.screenshot({path:process.env.TV_OVERLAY_SCREENSHOT_PATH});
        await video.evaluate(el=>{el.style.opacity='';document.getElementById('player').style.background='';});
      }
      await page.keyboard.press('ArrowUp');
      assert.equal(await active.locator('.overlay-channel-name').innerText(),'Test Channel','first row stays in overlay');
      await page.keyboard.press('ArrowDown');
      await active.locator('.overlay-channel-name').filter({hasText:'Second Channel'}).waitFor({state:'visible'});
      assert.deepEqual(await active.locator('.timeline .programme-cell:visible').allTextContents(),['Second programme','Second next']);
      assert.equal(await active.locator('.timeline .current').innerText(),'Second programme');
      assert.equal(await active.getAttribute('aria-current'),null);
      assert.equal(catalogRequests,1,'scrolling and opening overlay reuse catalog snapshot');
      assert.equal(infoRequests,0,'no per-channel EPG requests');
      await video.evaluate(el=>{el.currentTime=21;el.dispatchEvent(new Event('timeupdate'));});
      await lgBack(page);
      await overlay.waitFor({state:'hidden'});
      assert.deepEqual(await state(),{...before,time:21},'Back only closes overlay, preserving the advancing picture');
      assert.equal(await video.evaluate(el=>el.controls),playerControls,'Back restores prior native media controls');
      assert.deepEqual(requests,[first.id]);
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'visible'});
      assert.equal(await active.locator('.overlay-channel-name').innerText(),'Test Channel','reopen focuses the actual playing channel');
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'hidden'});
      assert.deepEqual(requests,[first.id],'selecting current channel does not reconnect');
      assert.equal(await video.evaluate(el=>el.controls),playerControls,'same-channel OK restores controls');
      assert.deepEqual(await state(),{...before,time:21});
      // Keyboard activation of the close button must dismiss, not tune the highlighted channel.
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown');
      await active.locator('.overlay-channel-name').filter({hasText:'Second Channel'}).waitFor({state:'visible'});
      const closeButton=page.getByRole('button',{name:'Закрыть список'});
      await closeButton.focus();
      assert.equal(await closeButton.evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'hidden'});
      assert.deepEqual(requests,[first.id],'the focused close button may not tune the selection');
      assert.deepEqual(await state(),{...before,time:21});
      // Pointer/touch users can dismiss the same overlay without leaving playback.
      await page.keyboard.press('Enter');
      await page.getByRole('button',{name:'Закрыть список'}).click();
      await overlay.waitFor({state:'hidden'});
      assert.deepEqual(await state(),{...before,time:21});

      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown');
      await active.locator('.overlay-channel-name').filter({hasText:'Second Channel'}).waitFor({state:'visible'});
      hold=true;
      const requested=page.waitForRequest(r=>r.url().endsWith('/play/'+second.id));
      await page.keyboard.press('Enter');await requested;
      assert.deepEqual(await state(),{...before,time:21},'old picture continues while tune is pending');
      await page.keyboard.press('Enter');
      assert.deepEqual(requests,[first.id,second.id],'one pending tune only');
      await page.keyboard.press('Escape');
      const responded=page.waitForResponse(r=>r.url().endsWith('/play/'+second.id));
      hold=false;release();await(await responded).finished();
      await page.waitForTimeout(100);
      assert.deepEqual(await state(),{...before,time:21},'cancelled late tune may not replace playback');
      await page.keyboard.press('Enter');
      await active.locator('.overlay-channel-name').filter({hasText:'Test Channel'}).waitFor({state:'visible'});
      await page.keyboard.press('ArrowDown');
      await active.locator('.overlay-channel-name').filter({hasText:'Second Channel'}).waitFor({state:'visible'});
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'hidden'});
      await page.locator('#player-title').getByText('Second Channel',{exact:true}).waitFor();
      assert.equal((await state()).src,base+'/'+second.id+'.m3u8');
      assert.equal((await state()).plays,before.plays+1);
      assert.equal(await video.evaluate(el=>el.controls),playerControls,'channel switch restores controls');
      assert.deepEqual(requests,[first.id,second.id,second.id]);
      await page.keyboard.press('Enter');
      await overlay.waitFor({state:'visible'});
      assert.equal(await active.locator('.overlay-channel-name').innerText(),'Second Channel');
      await page.evaluate(()=>window.history.back());
      await overlay.waitFor({state:'hidden'});
      assert.equal(await page.locator('#player').isVisible(),true,'history Back also closes overlay only');
      await page.keyboard.press('Escape');
      await page.locator('#browser').waitFor({state:'visible'});
      assert.equal(await page.locator('#player').isVisible(),false,'Back outside overlay exits playback as before');
      assert.equal((await state()).src,'');
      assert.equal(await active.locator('.name').innerText(),'Second Channel');
      assert.equal(await active.locator('.sub').innerText(),'Second programme','ordinary list still shows just the current title');
      assert.equal(await active.locator('.track').isVisible(),true);
      assert.equal(await active.locator('.timeline').isVisible(),false);
      assert.equal(await page.locator('#guide').isVisible(),true);
      assert.equal(await page.locator('#overlay-axis').isVisible(),false);
    } finally {if(release)release();}
  });
}

async function checkPlayerChannelsButton() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const back=page.getByRole('button',{name:'Каналы',exact:true});
    await back.waitFor({state:'visible'});
    await back.focus();
    assert.equal(await back.evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#browser.player-overlay').isVisible(),false,'focused Channels button retains original action');
    await page.locator('#browser').waitFor({state:'visible'});
    assert.equal(await page.locator('#player').isVisible(),false);
    assert.equal(await page.locator('#video').evaluate(el=>el.src),'');
  });
}

async function checkOverlayRecovery() {
  await compatibilityPage(async(page,catalog,openPlayer)=>{
    await stubMedia(page);
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now()+1000));
    await page.route('**/msx/web-tv/catalog',r=>r.fulfill({json:catalog}));
    await page.goto(base+'/msx/web-tv');
    await openPlayer();
    const overlay=page.locator('#browser.player-overlay'),video=page.locator('#video');
    await page.keyboard.press('Enter');
    await overlay.waitFor({state:'visible'});
    await video.evaluate(el=>{
      Object.defineProperty(el,'error',{configurable:true,value:{code:2}});
      el.dispatchEvent(new Event('error'));
    });
    await overlay.waitFor({state:'hidden'});
    assert.equal(await page.locator('#play-retry').innerText(),'Повторить (3)');
    await page.clock.runFor(3000);
    assert.equal(await video.evaluate(el=>el.testPlayCalls),2);
    await page.keyboard.press('Enter');
    await overlay.waitFor({state:'visible'});
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document,'hidden',{configurable:true,value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.equal(await overlay.isVisible(),false);
    assert.equal(await page.locator('#browser').isVisible(),true);
    assert.equal(await page.locator('#player').isVisible(),false);
    assert.equal(await video.evaluate(el=>el.src),'');
  });
}

try {
  await checkLiveChannelOverlay();
  await checkPlayerChannelsButton();
  await checkOverlayRecovery();
  await checkAutomaticRetry();
  await checkPendingPlayOnHide();
  await checkTvResume();
  await checkLiveEpg();
  await checkPlaybackLiveEpg();
  await checkLegacyWebApi();
  await checkHistoryBack();
  // The player suspends its watchdog on hidden pages. Keep this page in the foreground.
  await checkPlaybackRecovery();

  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await stubMedia(page);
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
  let loginAttempts=0;
  await startup.route('**/msx/access',r=>{
    loginAttempts++;
    assert.deepEqual(r.request().postDataJSON(),{code:'111111111111'});
    return r.fulfill({json:{response:loginAttempts===1?{status:400,message:'Неверный код'}:{status:200}}});
  });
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
    const focused=()=>startup.locator('#login-keys .key-active').getAttribute('data-login-key');
    assert.equal(await focused(),'1');
    await startup.keyboard.press('ArrowRight');
    assert.equal(await focused(),'2');
    await startup.keyboard.press('ArrowDown');
    assert.equal(await focused(),'5');
    await startup.keyboard.press('Enter');
    assert.equal(await startup.locator('#code').inputValue(),'5');
    await startup.keyboard.press('Backspace');
    assert.equal(await startup.locator('#code').inputValue(),'');
    await startup.keyboard.press('ArrowUp');
    await startup.keyboard.press('ArrowLeft');
    assert.equal(await focused(),'1');
    for(let i=0;i<12;i++)await startup.keyboard.press('Enter');
    assert.equal(await startup.locator('#code').inputValue(),'111111111111');
    assert.equal(await focused(),'submit');
    await startup.keyboard.press('Enter');
    await startup.locator('#status').filter({hasText:'Неверный код'}).waitFor();
    assert.equal(await focused(),'submit');
    await startup.keyboard.press('Backspace');
    await startup.keyboard.press('1');
    await startup.keyboard.press('Enter');
    await startup.getByRole('heading',{name:'Категории',exact:true}).waitFor();
    assert.equal(await startup.locator('#login').isVisible(),false);
    assert.equal(loginAttempts,2);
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
  await page.keyboard.press('ArrowLeft');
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
  const source=await page.locator('#video').evaluate(video=>video.src);
  assert.equal(source,base+'/sample.m3u8');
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
  assert.equal(await page.locator('#video').evaluate(video=>video.src),source);
  await page.keyboard.press('Escape');
  await page.locator('#player-info').waitFor({state:'hidden'});
  assert.equal(await page.locator('#player').isVisible(),true);
  await page.keyboard.press('Escape');
  await page.locator('#browser').waitFor({state:'visible'});
  assert.equal(await current(),1);
  await assertLayout('★ Channel '+stopped);
  // Switch to numbers, where the watched channel returns to its original number.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');
  await assertLayout('Channel 1');
  await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');
  await assertLayout('★ Channel '+stopped);
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('heading',{name:'Категории',exact:true}).waitFor();
  await assertLayout('Cinema');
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
  await page.keyboard.press('Escape');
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
  await page.keyboard.press('Escape');
  await page.locator('#heading').filter({hasText:'Поиск: CHA'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#search-screen').waitFor({state:'visible'});
  assert.equal(await page.locator('#search-query').innerText(),'CHA');
  await moveToKey('results');await page.keyboard.press('Enter');
  await page.locator('#heading').filter({hasText:'Поиск: CHA'}).waitFor();
  await page.keyboard.press('ArrowLeft');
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
  await lgBack(page);
  await page.waitForURL(base+'/msx/home.json');
  assert.deepEqual(errors,[]);
  console.log('Chromium: legacy API, LG Back, playback recovery, navigation, EPG and favorites passed');
}finally{
  await browser.close();
  await new Promise(r=>server.close(r));
}
