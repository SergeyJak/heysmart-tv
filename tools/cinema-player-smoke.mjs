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
  const filmId='1'.repeat(32),voiceId='2'.repeat(32),qualityId='3'.repeat(32),secondQualityId='5'.repeat(32),key='b'.repeat(64);
  const calls=[];
  const catalog={
    home:async()=>({kind:'films',title:'Фильмы',items:[{id:filmId,title:'Тестовый фильм',description:'Описание',action:'page'},{id:'4'.repeat(32),title:'Другой фильм',action:'page'}]}),
    navigate:async id=>{calls.push(id);return id===filmId?{kind:'voices',title:'Тестовый фильм',items:[{id:voiceId,title:'Озвучка',action:'page'}]}:{kind:'quality',title:'Качество',items:[{id:qualityId,title:'720p',action:'play'},{id:secondQualityId,title:'480p',action:'play'}]};},
    play:async id=>{calls.push(id);return {id,title:'Тестовый фильм',sources:[{label:id===qualityId?'720p':'480p',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'}]};}
  };
  const privateServer=createPlayerLab({preview:{key,catalog}});
  privateServer.listen(0,'127.0.0.1');await once(privateServer,'listening');
  try{
    await page.goto('http://127.0.0.1:'+privateServer.address().port+'/open/'+key);
    await page.locator('#titles button').first().waitFor();
    assert.equal(await page.locator('#titles button').count(),2);
    await page.locator('input[type=search]').fill('тестовый');
    assert.equal(await page.locator('#titles button').count(),1);
    await page.locator('#titles button').first().focus();await page.keyboard.press('Enter');
    await page.getByRole('button',{name:'Озвучка',exact:true}).waitFor();await page.keyboard.press('Enter');
    await page.getByRole('button',{name:'720p',exact:true}).waitFor();await page.keyboard.press('Enter');
    await until(page,()=>document.querySelector('video').currentTime>.25);
    assert.deepEqual(calls,[filmId,voiceId,qualityId]);
    await page.locator('#forward').click();
    await until(page,()=>document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
    await page.locator('#source').click();
    await until(page,()=>document.querySelector('#source').textContent==='480p'&&document.querySelector('video').currentTime>=9.8&&!document.querySelector('video').seeking);
    assert.deepEqual(calls,[filmId,voiceId,qualityId,secondQualityId]);
    await until(page,()=>document.querySelector('#overlay').classList.contains('controls-hidden'),8000);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('#overlay').evaluate(e=>e.classList.contains('controls-hidden')),false);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('input[type=search]').inputValue(),'тестовый');
    assert.equal(await page.locator('#titles button').count(),1);
    console.log('Cinema catalog: local filtering, voice/quality navigation, direct playback and return focus OK');
  }finally{await new Promise(resolve=>privateServer.close(resolve));}
}finally{try{if(browser)await browser.close();}finally{await new Promise(resolve=>server.close(resolve));}}
