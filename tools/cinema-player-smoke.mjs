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
    webm++;return route.fulfill({status:200,contentType:'video/webm',body:clip});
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
  await until(page,()=>document.querySelector('video').currentTime>=10);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#playback').isVisible(),false);
  assert.equal(await page.locator('video').getAttribute('src'),null);
  assert.equal(await page.evaluate(()=>document.activeElement.parentNode.id),'titles');
  console.log('Cinema player: failed-source recovery, real WebM playback, remote pause/seek/exit OK');
}finally{try{if(browser)await browser.close();}finally{await new Promise(resolve=>server.close(resolve));}}
