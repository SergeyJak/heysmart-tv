import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {createPlayerLab} from '../experiments/cinema-player/lab.mjs';

// Generated 25s, 64x64 VP8 blue-frame fixture; no third-party media or network.
const clip=Buffer.from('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','base64');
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
  await page.waitForFunction(()=>document.activeElement.parentNode.id==='titles');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>!document.querySelector('#playback').hidden);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Ошибка')||document.querySelector('#status').textContent.includes('Не удалось'));
  assert.ok(mp4>0);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'source');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.25,{},{timeout:10000});
  assert.ok(webm>0);
  await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('video').paused);
  await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('video').currentTime>=10);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#playback').isVisible(),false);
  assert.equal(await page.locator('video').getAttribute('src'),null);
  assert.equal(await page.evaluate(()=>document.activeElement.parentNode.id),'titles');
  console.log('Cinema player: failed-source recovery, real WebM playback, remote pause/seek/exit OK');
}finally{try{if(browser)await browser.close();}finally{await new Promise(resolve=>server.close(resolve));}}
