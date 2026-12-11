(function(){
'use strict';
var el=function(id){return document.getElementById(id);};
var video=el('video'), playback=el('playback'), catalog=el('catalog'), status=el('status');
var item=null, source=0, selected=null, generation=0, timer=null, returnTime=0;
var buttons=['backward','toggle','forward','source','retry','back'].map(el);
function say(message){status.textContent=message;}
function stopTimer(){if(timer!==null){clearTimeout(timer);timer=null;}}
function stop(){generation++;stopTimer();video.pause();video.removeAttribute('src');video.load();progress();}
function time(t){if(!isFinite(t)||t<0)return '0:00';return Math.floor(t/60)+':'+('0'+Math.floor(t%60)).slice(-2);}
function progress(){var d=video.duration,t=video.currentTime;el('progress').value=isFinite(d)&&d>0?Math.min(1,t/d):0;el('clock').textContent=time(t)+' / '+time(d);}
function play(){var run=generation;try{var p=video.play();if(p&&p.catch)p.catch(function(){if(item&&run===generation)say('Не удалось начать. Нажмите OK или Повторить.');});}catch(e){say('Воспроизведение недоступно.');}}
function start(index,resume){stop();source=index;returnTime=resume||0;var run=generation;el('source').textContent=item.sources[index].label;say('Подключение…');video.src=item.sources[index].url;video.load();timer=setTimeout(function(){if(item&&run===generation){say('Нет начала воспроизведения. Повторите или смените формат.');}},15000);play();}
function seek(delta){if(isFinite(video.duration)&&video.duration>0)try{video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+delta));}catch(e){}}
function toggle(){if(video.paused)play();else video.pause();}
function close(){item=null;stop();returnTime=0;playback.hidden=true;catalog.hidden=false;if(selected)selected.focus();}
function open(entry,button){item=entry;selected=button;catalog.hidden=true;playback.hidden=false;el('title').textContent=entry.title;el('toggle').focus();start(0,0);}
video.addEventListener('loadedmetadata',function(){if(item&&returnTime&&isFinite(video.duration)){try{video.currentTime=Math.min(returnTime,Math.max(0,video.duration-.25));}catch(e){}returnTime=0;}progress();});
video.addEventListener('timeupdate',progress);
video.addEventListener('playing',function(){if(item){stopTimer();say('Воспроизводится');el('toggle').textContent='Пауза';}});
video.addEventListener('pause',function(){el('toggle').textContent='Играть';});
video.addEventListener('waiting',function(){if(item)say('Буферизация…');});
video.addEventListener('ended',function(){if(item)say('Видео завершено.');});
video.addEventListener('error',function(){if(item&&video.getAttribute('src')){stopTimer();say('Ошибка видео: '+(video.error?video.error.code:'?')+'. Повторите или смените формат.');}});
el('toggle').onclick=toggle;el('backward').onclick=function(){seek(-10);};el('forward').onclick=function(){seek(10);};el('retry').onclick=function(){if(item)start(source,returnTime||video.currentTime);};el('source').onclick=function(){if(item)start((source+1)%item.sources.length,returnTime||video.currentTime);};el('back').onclick=close;
document.addEventListener('keydown',function(e){var k=e.key,c=e.keyCode;if((k==='Enter'||c===13)&&document.activeElement&&document.activeElement.tagName==='BUTTON'){e.preventDefault();if(!e.repeat)document.activeElement.click();return;}if(!item)return;if(k==='Escape'||k==='Backspace'||k==='BrowserBack'||k==='GoBack'||c===461||c===10009){e.preventDefault();close();return;}if(k==='ArrowLeft'||k==='ArrowRight'||c===37||c===39){e.preventDefault();var pos=buttons.indexOf(document.activeElement);buttons[(Math.max(0,pos)+(k==='ArrowLeft'||c===37?-1:1)+buttons.length)%buttons.length].focus();}else if(k==='MediaPlayPause'||c===179||c===10252){e.preventDefault();toggle();}else if(k==='MediaFastForward'||c===417){e.preventDefault();seek(10);}else if(k==='MediaRewind'||c===412){e.preventDefault();seek(-10);}});
var xhr=new XMLHttpRequest();xhr.open('GET','/catalog.json');xhr.timeout=10000;
function failure(){el('catalog-status').textContent='Каталог недоступен. Перезагрузите страницу.';}
xhr.onerror=failure;xhr.ontimeout=failure;
xhr.onload=function(){if(xhr.status!==200)return failure();try{var data=JSON.parse(xhr.responseText);data.items.forEach(function(entry){var b=document.createElement('button');b.textContent=entry.title+' · '+entry.description;b.onclick=function(){open(entry,b);};el('titles').appendChild(b);});el('catalog-status').textContent=data.provider==='filmix-preview'?'Приватная проверка воспроизведения · Filmix':'Только открытый тестовый материал. Filmix не подключён.';if(el('titles').firstChild)el('titles').firstChild.focus();}catch(e){failure();}};xhr.send();
}());