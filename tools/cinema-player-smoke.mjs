import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {createPlayerLab} from '../experiments/cinema-player/lab.mjs';

// Generate a reproducible 25-second fixture without external network access.
const tmp=mkdtempSync(join(tmpdir(),'cinema-fixture-'));let clip;
try{const file=join(tmp,'clip.webm');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=64x64:r=10:d=25','-c:v','libvpx','-an',file]);clip=readFileSync(file);}finally{rmSync(tmp,{recursive:true,force:true});}
async function until(page,predicate,timeout=10000){const end=Date.now()+timeout;while(Date.now()<end){if(await page.evaluate(predicate))return;await delay(100);}throw new Error('Timed out: '+predicate.toString());}
const server=createPlayerLab();server.listen(0,'127.0.0.1');await once(server,'listening');
let browser;
try{
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const base='http://127.0.0.1:'+server.address().port;
  let mp4=0,webm=0;
  await page.route('https://interactive-examples.mdn.mozilla.net/**',async route=>{
    if(route.request().url().endsWith('.mp4')){mp4++;return route.abort();}
    webm++;
    const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
    if(!range)return route.fulfill({status:200,contentType:'video/webm',headers:{'accept-ranges':'bytes','content-length':String(clip.length)},body:clip});
    const start=Number(range[1]),end=Math.min(range[2]?Number(range[2]):clip.length-1,clip.length-1);
    if(start>end)return route.fulfill({status:416,headers:{'content-range':'bytes */'+clip.length}});
    return route.fulfill({status:206,contentType:'video/webm',headers:{'accept-ranges':'bytes','content-range':'bytes '+start+'-'+end+'/'+clip.length,'content-length':String(end-start+1)},body:clip.subarray(start,end+1)});
  });
  await page.goto(base);
  await until(page,()=>document.activeElement.parentNode.id==='titles');
  await page.keyboard.press('Enter');
  await until(page,()=>!document.querySelector('#playback').hidden);
  await until(page,()=>document.querySelector('#status').textContent.includes('Ошибка')||document.querySelector('#status').textContent.includes('Не удалось'));
  assert.ok(mp4>0);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'source');
  await page.keyboard.press('Enter');
  await until(page,()=>document.querySelector('video').currentTime>.25);
  assert.ok(webm>0);
  await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');
  await until(page,()=>document.querySelector('video').paused);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
  await until(page,()=>document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#playback').isVisible(),false);
  assert.equal(await page.locator('video').getAttribute('src'),null);
  assert.equal(await page.evaluate(()=>document.activeElement.parentNode.id),'titles');
  console.log('Cinema player: failed-source recovery, real WebM playback, remote pause/seek/exit OK');
  const filmId='1'.repeat(32),voiceId='2'.repeat(32),qualityId='3'.repeat(32),secondQualityId='5'.repeat(32),bestQualityId='6'.repeat(32),key='b'.repeat(64);
  const calls=[],searchCalls=[];let expireSearch=false;
  const retainedPageIds=()=>expireSearch?['home']:['home','results','voices','qualities'];
  const catalog={
    retainedPageIds,
    search:async term=>{searchCalls.push(term);if(term==='Лимит')throw Object.assign(Error('limited'),{status:429,retryAfter:3600});return {pageId:'results',kind:'browse',title:'Поиск: '+term,searchQuery:term,items:[{id:filmId,title:'Тестовый фильм',action:'page',poster:'https://img.example.test/'+(term==='Остров'?'limited.jpg':'small.jpg'),posterFallback:'https://img.example.test/thumb.jpg'}]};},
    home:async()=>({pageId:'home',kind:'films',title:'Фильмы',items:[{id:filmId,title:'Тестовый фильм',description:'Описание',action:'page'},{id:'4'.repeat(32),title:'Другой фильм',action:'page'}]}),
    navigate:async id=>{calls.push(id);if(expireSearch)throw Object.assign(Error('stale'),{status:404});return id===filmId?{pageId:'voices',kind:'voices',title:'Тестовый фильм',items:[{id:voiceId,title:'Озвучка',action:'page'}]}:{pageId:'qualities',kind:'quality',title:'Качество',items:[{id:qualityId,title:'720p',action:'play'},{id:bestQualityId,title:'4K UHD',action:'play'},{id:secondQualityId,title:'480p',action:'play'}]};},
    play:async id=>{calls.push(id);return {id,title:'Тестовый фильм',sources:[{label:id===bestQualityId?'4K UHD':id===qualityId?'720p':'480p',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'}]};}
  };
  const privateServer=createPlayerLab({preview:{key,catalog}});
  privateServer.listen(0,'127.0.0.1');await once(privateServer,'listening');
  try{
    let fallbackImages=0;
    await page.route('https://img.example.test/limited.jpg',route=>route.fulfill({status:429,headers:{'retry-after':'3600'},body:''}));
    await page.route('https://img.example.test/thumb.jpg',route=>{fallbackImages++;return route.abort();});
    await page.route('https://img.example.test/small.jpg',route=>route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="96"><rect width="64" height="96" fill="navy"/></svg>'}));
    await page.goto('http://127.0.0.1:'+privateServer.address().port+'/open/'+key);
    await page.locator('#titles button').first().waitFor();
    assert.equal(await page.locator('#titles button').count(),2);
    const originalCard=await page.locator('#titles button').first().elementHandle();
    await page.locator('input[type=search]').fill('те');
    await delay(950);
    assert.deepEqual(searchCalls,[]);
    assert.equal(await page.locator('#titles button:visible').count(),1);
    assert.equal(await originalCard.evaluate(card=>card===document.querySelector('#titles button')),true);
    await page.locator('#titles button').first().focus();await page.keyboard.press('Enter');
    const voice=page.getByRole('button',{name:'Озвучка',exact:true});
    await voice.waitFor();
    await page.evaluate(()=>{
      const previousOpen=XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open=function(method,url){
        if(url===window.testCatalogPath)
          this.addEventListener('loadend',()=>{window.testCatalogComplete=true;},{once:true});
        return previousOpen.apply(this,arguments);
      };
    });
    async function holdCatalog(path){
      await page.evaluate(path=>{window.testCatalogPath=path;window.testCatalogComplete=false;},path);
      let release,notify;
      const gate=new Promise(resolve=>{release=resolve;});
      const started=new Promise(resolve=>{notify=resolve;});
      await page.route(url=>url.pathname===path,async route=>{notify();await gate;return route.continue();},{times:1});
      return {started,finish:async()=>{release();await until(page,()=>window.testCatalogComplete);}};
    }
    const waitingForList=await holdCatalog('/catalog/page/'+voiceId);
    await page.keyboard.press('Enter');
    await waitingForList.started;
    await page.keyboard.press('Escape');
    await waitingForList.finish();
    assert.deepEqual(calls,[filmId,voiceId],'Back during the list must prevent the play lookup');
    assert.equal(await page.locator('#playback').isVisible(),false);
    assert.equal(await voice.isVisible(),true);
    const waitingForVideo=await holdCatalog('/catalog/play/'+bestQualityId);
    await page.keyboard.press('Enter');
    await waitingForVideo.started;
    await page.keyboard.press('Escape');
    await waitingForVideo.finish();
    assert.deepEqual(calls,[filmId,voiceId,voiceId,bestQualityId]);
    assert.equal(await page.locator('#playback').isVisible(),false,'Back during the play lookup must prevent video loading');
    assert.equal(await page.locator('video').getAttribute('src'),null);
    assert.equal(await voice.isVisible(),true);
    calls.splice(1);
    await page.keyboard.press('Enter');
    await until(page,()=>document.querySelector('video').currentTime>.25);
    assert.equal(await page.locator('#source').textContent(),'4K UHD');
    assert.deepEqual(calls,[filmId,voiceId,bestQualityId]);
    await page.locator('#forward').click();
    await until(page,()=>document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
    await page.locator('#source').click();
    assert.deepEqual(await page.locator('#quality-menu button').allTextContents(),['4K UHD','720p','480p']);
    assert.equal(await page.locator('#quality-menu button[aria-pressed=true]').textContent(),'4K UHD');
    await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
    await until(page,()=>document.querySelector('#source').textContent==='480p'&&document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
    assert.deepEqual(calls,[filmId,voiceId,bestQualityId,secondQualityId]);
    await page.locator('#source').click();
    assert.equal(await page.locator('#quality-menu button[aria-pressed=true]').textContent(),'480p');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#quality-menu').isVisible(),false);
    assert.equal(await page.locator('#playback').isVisible(),true);
    assert.deepEqual(calls,[filmId,voiceId,bestQualityId,secondQualityId]);
    const waitingForSwitch=await holdCatalog('/catalog/play/'+qualityId);
    await page.locator('#source').click();
    await page.getByRole('button',{name:'720p',exact:true}).click();
    await waitingForSwitch.started;
    await page.evaluate(()=>{const video=document.querySelector('video');video.pause();video.currentTime=0;});
    await until(page,()=>{const v=document.querySelector('video');return !v.seeking&&v.currentTime===0;});
    await waitingForSwitch.finish();
    await until(page,()=>{const v=document.querySelector('video');return v.currentTime>.25&&!v.seeking;});
    assert.equal(await page.locator('#source').textContent(),'720p');
    assert.ok(await page.locator('video').evaluate(v=>v.currentTime<5),'quality switch must retain a fresh seek to 0:00');
    assert.deepEqual(calls,[filmId,voiceId,bestQualityId,secondQualityId,qualityId]);
    await until(page,()=>document.querySelector('#overlay').classList.contains('controls-hidden'),8000);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('#overlay').evaluate(e=>e.classList.contains('controls-hidden')),false);
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Озвучка',exact:true}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('input[type=search]').inputValue(),'те');
    assert.equal(await page.locator('#titles button:visible').count(),1);
    assert.deepEqual(searchCalls,[]);
    const searchBox=page.locator('input[type=search]');
    assert.equal(await page.getByRole('button',{name:'Искать в Filmix',exact:true}).count(),0);
    // Rapid input stays local until a single 800 ms quiet period.
    await searchBox.fill('Лео');
    await delay(150);
    await searchBox.fill('Леон');
    assert.deepEqual(searchCalls,[]);
    await page.getByRole('heading',{name:'Поиск: Леон'}).waitFor();
    assert.deepEqual(searchCalls,['Леон']);
    assert.equal(await searchBox.inputValue(),'Леон');
    assert.equal(await page.locator('#titles button:visible').count(),1);
    assert.equal(await searchBox.evaluate(e=>document.activeElement===e),true);
    await page.locator('#titles .low-res-poster').waitFor();
    assert.equal(await page.locator('#titles img').evaluate(img=>img.naturalWidth),64);
    assert.ok(await page.locator('#titles img').evaluate(img=>img.getBoundingClientRect().width<=64));
    // Back and clearing the input never automatically submit another query.
    await page.keyboard.press('Escape');
    assert.equal(await searchBox.inputValue(),'Леон');
    await delay(950);assert.deepEqual(searchCalls,['Леон']);
    await searchBox.fill('Леон 2');
    await page.getByRole('heading',{name:'Поиск: Леон 2'}).waitFor();
    await page.locator('#titles .low-res-poster').waitFor();
    const localRequests=[];
    page.on('request',req=>{if(new URL(req.url()).origin===new URL(page.url()).origin)localRequests.push(new URL(req.url()).pathname);});
    expireSearch=true;
    await page.locator('#titles button:visible').first().click();
    await page.getByRole('heading',{name:'Фильмы',exact:true}).waitFor();
    assert.equal(await searchBox.inputValue(),'Леон 2');
    assert.deepEqual(localRequests,['/catalog/page/'+filmId]);
    assert.match(await page.locator('#catalog-status').textContent(),/Карточка больше недоступна/);
    expireSearch=false;
    const limitedPoster=page.waitForResponse(res=>res.url()==='https://img.example.test/limited.jpg');
    await searchBox.fill('Остров');
    assert.equal((await limitedPoster).status(),429);
    await page.locator('#titles img[hidden]').waitFor({state:'attached'});
    assert.equal(fallbackImages,0,'an opaque image error must not trigger a second request');
    await searchBox.fill('');
    await page.getByRole('heading',{name:'Фильмы',exact:true}).waitFor();
    await delay(950);assert.deepEqual(searchCalls,['Леон','Леон 2','Остров']);
    // A slow query must not replace newer input; only the newest queued term may follow.
    let letSearchFinish;
    const searchGate=new Promise(resolve=>{letSearchFinish=resolve;});
    let notifyStarted;
    const slowStarted=new Promise(resolve=>{notifyStarted=resolve;});
    await page.route(url=>url.pathname==='/catalog/search',async route=>{
      if(new URL(route.request().url()).searchParams.get('q')==='Медленный'){notifyStarted();await searchGate;}
      return route.continue();
    });
    await searchBox.fill('Медленный');
    await slowStarted;
    await searchBox.fill('Промежуточный');
    await delay(900);
    await searchBox.fill('Дюна');
    await delay(900);
    assert.deepEqual(searchCalls,['Леон','Леон 2','Остров']);
    assert.equal(await searchBox.inputValue(),'Дюна');
    letSearchFinish();
    await page.getByRole('heading',{name:'Поиск: Дюна'}).waitFor();
    assert.equal(await searchBox.inputValue(),'Дюна');
    assert.deepEqual(searchCalls,['Леон','Леон 2','Остров','Медленный','Дюна']);
    function holdSearch(term){
      let release,started;
      const gate=new Promise(resolve=>{release=resolve;});
      const received=new Promise(resolve=>{started=resolve;});
      const installed=page.route(url=>url.pathname==='/catalog/search'&&url.searchParams.get('q')===term,async route=>{
        started();await gate;return route.continue();
      });
      return {release,received,installed};
    }
    // A remote-control selection during search must run once, without waiting for a second click.
    const selecting=holdSearch('Тестовый');
    await selecting.installed;
    await searchBox.fill('Тестовый');
    await selecting.received;
    const callsBeforeSelection=calls.length;
    await page.locator('#titles button:visible').first().focus();
    await page.keyboard.press('Enter');
    assert.equal(calls.length,callsBeforeSelection);
    selecting.release();
    await page.getByRole('button',{name:'Озвучка',exact:true}).waitFor();
    assert.deepEqual(calls.slice(callsBeforeSelection),[filmId]);
    await page.keyboard.press('Escape');
    // Re-entering the active term uses the response already in flight.
    const repeating=holdSearch('Повторяемый');
    await repeating.installed;
    await searchBox.fill('Повторяемый');
    await repeating.received;
    await searchBox.fill('Промежуток');
    await delay(900);
    await searchBox.fill('Повторяемый');
    await delay(900);
    repeating.release();
    await page.getByRole('heading',{name:'Поиск: Повторяемый'}).waitFor();
    await delay(950);
    assert.deepEqual(searchCalls,['Леон','Леон 2','Остров','Медленный','Дюна','Тестовый','Повторяемый']);
    // Even a newer queued query must not be sent after an observed provider 429.
    let releaseLimit,notifyLimitStarted;
    const limitGate=new Promise(resolve=>{releaseLimit=resolve;});
    const limitStarted=new Promise(resolve=>{notifyLimitStarted=resolve;});
    await page.route(url=>url.pathname==='/catalog/search'&&url.searchParams.get('q')==='Лимит',async route=>{
      notifyLimitStarted();await limitGate;return route.continue();
    });
    await searchBox.fill('Лимит');
    await limitStarted;
    await searchBox.fill('Новый запрос');
    await delay(900);
    releaseLimit();
    await until(page,()=>document.querySelector('#catalog-status').textContent.includes('приостановлены'));
    await searchBox.fill('Ещё запрос');
    await delay(950);
    assert.deepEqual(searchCalls,['Леон','Леон 2','Остров','Медленный','Дюна','Тестовый','Повторяемый','Лимит']);
    assert.equal(await searchBox.inputValue(),'Ещё запрос');
    console.log('Cinema catalog: debounced search, latest-only queue, no retries after 429 and focus OK');
  }finally{await new Promise(resolve=>privateServer.close(resolve));}
  // Audio options are resolved on demand; the first is selected without probing others.
  {
    const voice2='7'.repeat(32),voice3='8'.repeat(32),alternateQuality='9'.repeat(32);
    const audioCalls=[],audioPlayCalls=[];let single=false;
    const audioCatalog={
      home:async()=>({pageId:'home',kind:'films',title:'Фильмы',items:[{id:filmId,title:'Фильм',action:'page'}]}),
      navigate:async id=>{
        audioCalls.push(id);
        if(id===filmId)return {kind:'voices',pageId:'audio-options',title:'Фильм',audioChoices:true,items:[{id:voiceId,title:'Дубляж',action:'page'},...(!single?[{id:voice2,title:'Многоголосый',action:'page'},{id:voice3,title:'Оригинал',action:'page'}]:[])]};
        if(id===voiceId)return {kind:'quality',pageId:'dub',title:'Фильм',items:[{id:qualityId,title:'720p',action:'play'},{id:bestQualityId,title:'4K UHD',action:'play'}]};
        if(id===voice2)return {kind:'quality',pageId:'multi',title:'Фильм',items:[{id:secondQualityId,title:'480p',action:'play'},{id:alternateQuality,title:'FullHD (1080)',action:'play'}]};
        throw Object.assign(Error('limited'),{status:429,retryAfter:3600});
      },
      play:async id=>{audioPlayCalls.push(id);return {id,title:'Фильм',sources:[{label:id===bestQualityId?'4K UHD':id===alternateQuality?'FullHD (1080)':id===qualityId?'720p':'480p',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'}]};}
    };
    const audioServer=createPlayerLab({preview:{key,catalog:audioCatalog}});
    audioServer.listen(0,'127.0.0.1');await once(audioServer,'listening');
    try{
      await page.goto('http://127.0.0.1:'+audioServer.address().port+'/open/'+key);
      await page.locator('#titles button').first().click();
      await until(page,()=>document.querySelector('video').currentTime>.25);
      assert.deepEqual(audioCalls,[filmId,voiceId]);
      assert.deepEqual(audioPlayCalls,[bestQualityId]);
      assert.equal(await page.locator('#source').textContent(),'4K UHD');
      assert.match(await page.locator('#audio').textContent(),/Дубляж/);
      await page.locator('#forward').click();
      await until(page,()=>document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
      await page.locator('#audio').click();
      assert.equal(await page.locator('#quality-menu button[aria-pressed=true]').textContent(),'Дубляж');
      await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
      await until(page,()=>document.querySelector('#source').textContent==='FullHD (1080)'&&document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
      assert.deepEqual(audioCalls,[filmId,voiceId,voice2]);
      assert.deepEqual(audioPlayCalls,[bestQualityId,alternateQuality]);
      await page.locator('#source').click();
      assert.deepEqual(await page.locator('#quality-menu button').allTextContents(),['FullHD (1080)','480p']);
      await page.getByRole('button',{name:'480p',exact:true}).click();
      await until(page,()=>document.querySelector('#source').textContent==='480p'&&document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#playback').isVisible(),false);
      await page.getByRole('heading',{name:'Фильмы',exact:true}).waitFor();
      single=true;
      await page.locator('#titles button').first().click();
      await until(page,()=>document.querySelector('video').currentTime>.25);
      assert.equal(await page.locator('#audio').isVisible(),false);
      assert.equal(await page.locator('#source').textContent(),'4K UHD');
      await page.keyboard.press('Escape');
      single=false;
      await page.locator('#titles button').first().click();
      await until(page,()=>document.querySelector('video').currentTime>.25);
      await page.locator('#audio').click();
      await page.getByRole('button',{name:'Оригинал',exact:true}).click();
      await until(page,()=>document.querySelector('#status').textContent.includes('приостановлены'));
      assert.equal(await page.locator('video').getAttribute('src'),null);
      assert.equal(await page.locator('#audio').isDisabled(),true);
      assert.deepEqual(audioPlayCalls,[bestQualityId,alternateQuality,secondQualityId,bestQualityId,bestQualityId]);
    }finally{await new Promise(resolve=>audioServer.close(resolve));}
  }
  // The actual media request never escapes Chromium: the fixture supplies the 429 locally.
  for(const mode of ['catalog','preview']){
    const url='https://media.example.test/blocked.mp4';
    const item={id:qualityId,title:'Тест 429',description:'Видео',sources:[{label:'720p',url}]};
    let nativeRequests=0,reported=0,playRequests=0;
    const provider={
      assertReady:async()=>{if(reported)throw Object.assign(Error('hold'),{status:503,reviewRequired:true});},
      recordMediaFailure:async()=>{reported++;return {reviewRequired:true};}
    };
    const failureCatalog={
      home:async()=>({kind:'quality',title:'Качество',items:[{id:qualityId,title:'720p',action:'play'}]}),
      play:async()=>{playRequests++;return item;}
    };
    const modeConfig=mode==='catalog'?{catalog:failureCatalog}:{items:[item]};
    const failureServer=createPlayerLab({preview:{key,provider,...modeConfig}});
    failureServer.listen(0,'127.0.0.1');await once(failureServer,'listening');
    const tab=await browser.newPage();
    try{
      await tab.route(url,async route=>{nativeRequests++;return route.fulfill({status:429,headers:{'retry-after':'36000'},body:''});});
      await tab.goto('http://127.0.0.1:'+failureServer.address().port+'/open/'+key);
      const note=tab.waitForResponse(r=>r.url().endsWith('/media-failure')&&r.request().method()==='POST');
      await tab.locator('#titles button').first().click();
      await until(tab,()=>document.querySelector('#status').textContent.includes('Повтор заблокирован'));
      assert.equal((await note).status(),200);
      await until(tab,()=>localStorage.getItem('cinema-unrecorded-media-review')===null);
      assert.equal(await tab.locator('video').getAttribute('src'),null);
      assert.equal(await tab.locator('#retry').isDisabled(),true);
      assert.equal(await tab.locator('#source').isDisabled(),true);
      await tab.locator('#back').click();
      await tab.locator('#titles button').first().click();
      assert.equal(await tab.locator('#playback').isVisible(),false);
      await tab.reload();
      await until(tab,()=>document.querySelector('#catalog-status').textContent.includes('Повтор заблокирован'));
      assert.equal(await tab.locator('#titles button').count(),0);
      assert.equal(nativeRequests,1);
      assert.equal(playRequests,mode==='catalog'?1:0);
      assert.equal(reported,1);
    }finally{
      await tab.close();
      await new Promise(resolve=>failureServer.close(resolve));
    }
  }
  console.log('Cinema player: ambiguous native failure stops playback until reviewed in both private modes');
  // Decode failures are not rate limits. Simulate a native code 3 and recover only on explicit quality change.
  const decodeMovie='https://media.example.test/decode.webm',decodeAlternative='https://media.example.test/other.webm';
  let decodeNotes=0,decodeLoads=0;
  const decodeServer=createPlayerLab({preview:{key,provider:{assertReady:async()=>{},recordMediaFailure:async()=>{decodeNotes++;return 30;}},items:[{
    id:qualityId,title:'Декодирование',description:'Видео',sources:[{label:'720p',url:decodeMovie},{label:'480p',url:decodeAlternative}]
  }]}});
  decodeServer.listen(0,'127.0.0.1');await once(decodeServer,'listening');
  const decodeTab=await browser.newPage();
  try{
    await decodeTab.route('https://media.example.test/**',async route=>{
      decodeLoads++;
      return route.fulfill({status:200,contentType:'video/webm',body:clip});
    });
    await decodeTab.goto('http://127.0.0.1:'+decodeServer.address().port+'/open/'+key);
    await decodeTab.locator('#titles button').first().click();
    await until(decodeTab,()=>document.querySelector('video').currentTime>.25);
    await decodeTab.evaluate(()=>{
      const video=document.querySelector('video');
      Object.defineProperty(video,'error',{configurable:true,value:{code:3}});
      video.dispatchEvent(new Event('error'));
      delete video.error;
    });
    assert.match(await decodeTab.locator('#status').textContent(),/декодирования/);
    assert.equal(await decodeTab.locator('video').getAttribute('src'),null);
    assert.equal(await decodeTab.locator('#source').isDisabled(),false);
    assert.equal(await decodeTab.locator('#retry').isDisabled(),true);
    assert.equal(decodeNotes,0);
    const before=decodeLoads;
    await decodeTab.locator('#source').click();
    await until(decodeTab,()=>document.querySelector('#source').textContent==='480p'&&document.querySelector('video').currentTime>.25);
    assert.ok(decodeLoads>before);
    assert.equal(decodeNotes,0);
  }finally{
    await decodeTab.close();
    await new Promise(resolve=>decodeServer.close(resolve));
  }
  console.log('Cinema player: decode failure offers explicit quality change without global pause');
  // Opening a preview does not grant future loads after another tool sets a pause.
  const movie='https://media.example.test/movie.webm';
  const alternative='https://media.example.test/alternative.webm';
  let blocked=false,reported=0,readiness=0,mediaLoads=0;
  const previewProvider={
    assertReady:async()=>{readiness++;if(blocked)throw Object.assign(Error('hold'),{status:429,retryAfter:36000});},
    recordMediaFailure:async()=>{reported++;return 36000;}
  };
  const sharedServer=createPlayerLab({preview:{key,provider:previewProvider,items:[{
    id:qualityId,title:'Автозапуск',description:'Видео',sources:[{label:'720p',url:movie},{label:'480p',url:alternative}]
  }]}});
  sharedServer.listen(0,'127.0.0.1');await once(sharedServer,'listening');
  const sharedTab=await browser.newPage();
  try{
    await sharedTab.addInitScript(()=>{
      let first=true;
      const real=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(first){first=false;return Promise.reject(new DOMException('Gesture required','NotAllowedError'));}
        return real.call(this);
      };
    });
    await sharedTab.route('https://media.example.test/**',async route=>{
      mediaLoads++;
      return route.fulfill({status:200,contentType:'video/webm',body:clip});
    });
    await sharedTab.goto('http://127.0.0.1:'+sharedServer.address().port+'/open/'+key);
    await sharedTab.locator('#titles button').first().click();
    await until(sharedTab,()=>document.querySelector('#status').textContent.includes('заблокировал автозапуск'));
    assert.equal(reported,0);
    assert.equal(await sharedTab.locator('#toggle').isDisabled(),false);
    await sharedTab.locator('#toggle').click();
    await until(sharedTab,()=>document.querySelector('video').currentTime>.25);
    await sharedTab.locator('#toggle').click();
    assert.equal(await sharedTab.locator('video').evaluate(video=>video.paused),true);
    blocked=true;
    const before=mediaLoads,checks=readiness;
    await sharedTab.locator('#source').click();
    await until(sharedTab,()=>document.querySelector('#status').textContent.includes('приостановлены'));
    assert.equal(await sharedTab.locator('video').getAttribute('src'),null);
    assert.equal(await sharedTab.locator('#retry').isDisabled(),true);
    assert.equal(mediaLoads,before);
    assert.equal(readiness,checks+1);
    assert.equal(reported,0);
  }finally{
    await sharedTab.close();
    await new Promise(resolve=>sharedServer.close(resolve));
  }
  console.log('Cinema player: autoplay grant and fresh shared-pause check before manual media');
}finally{try{if(browser)await browser.close();}finally{await new Promise(resolve=>server.close(resolve));}}
