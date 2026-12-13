(function(){
'use strict';
var el=function(id){return document.getElementById(id);};
var video=el('video'), playback=el('playback'), catalog=el('catalog'), status=el('status');
var item=null, source=0, selected=null, generation=0, timer=null, returnTime=0;
var catalogMode=false, privateMode=document.body.getAttribute('data-private')==='true', mediaFailed=false, overlayTimer=null, activeQualityId=null, qualityBusy=false, qualityChoices=[];
var overlay=el('overlay'), qualityMenu=document.createElement('div');
qualityMenu.id='quality-menu';qualityMenu.hidden=true;qualityMenu.setAttribute('role','group');qualityMenu.setAttribute('aria-label','Выбор качества');
overlay.insertBefore(qualityMenu,el('buttons').nextSibling);
var autoQualityPage=null, catalogSelection=null, audioContext=null;
var audioButton=document.createElement('button'), menuOwner=null;
audioButton.id='audio';audioButton.textContent='Озвучка';audioButton.hidden=true;audioButton.setAttribute('aria-expanded','false');
el('buttons').insertBefore(audioButton,el('retry'));
function qualityRank(label){
  var key=String(label||'').trim().toLowerCase();
  if(key==='4k'||key==='4k uhd'||key==='2160p')return 2160;
  if(key==='fullhd (1080)')return 1080;
  if(key==='720p'||key==='480p'||key==='360p')return parseInt(key,10);
  return 0;
}
function rankedQualities(page){return page.items.filter(function(c){return c.action==='play';}).sort(function(a,b){return qualityRank(b.title)-qualityRank(a.title);});}
function hideQualityMenu(focus){var owner=menuOwner||el('source');menuOwner=null;qualityMenu.hidden=true;qualityMenu.textContent='';owner.setAttribute('aria-expanded','false');if(focus)owner.focus();}
function showQualityMenu(){
  if(!qualityMenu.hidden){var same=menuOwner===el('source');hideQualityMenu(same);if(same){revealControls();return;}}
  clearOverlay();qualityMenu.textContent='';qualityMenu.hidden=false;menuOwner=el('source');menuOwner.setAttribute('aria-expanded','true');qualityMenu.setAttribute('aria-label','Выбор качества');
  var active=null;
  qualityChoices.forEach(function(choice){
    var b=document.createElement('button');b.textContent=choice.title;b.setAttribute('aria-pressed',String(choice.id===activeQualityId));
    if(choice.id===activeQualityId)active=b;
    b.onclick=function(){hideQualityMenu(true);if(choice.id!==activeQualityId)switchQuality(choice);else revealControls();};
    qualityMenu.appendChild(b);
  });
  (active||qualityMenu.firstChild).focus();
}
function revealControls(){overlay.classList.remove('controls-hidden');if(overlayTimer!==null)clearTimeout(overlayTimer);overlayTimer=null;if(item&&!video.paused&&!mediaFailed&&qualityMenu.hidden){overlayTimer=setTimeout(function(){if(item&&!video.paused&&!mediaFailed&&!qualityBusy&&qualityMenu.hidden)overlay.classList.add('controls-hidden');},5000);}}
function clearOverlay(){if(overlayTimer!==null)clearTimeout(overlayTimer);overlayTimer=null;overlay.classList.remove('controls-hidden');}
var buttons=['backward','toggle','forward','source','audio','retry','back'].map(el);
function refreshAudioButton(){
  audioButton.hidden=!audioContext||audioContext.page.items.length<2;
  audioButton.disabled=qualityBusy||mediaFailed&&failureKind!=='decode';
  var voice=audioContext&&audioContext.page.items.filter(function(c){return c.id===audioContext.id;})[0];
  audioButton.textContent=voice?'Озвучка: '+voice.title:'Озвучка';
}
function showAudioMenu(){
  if(!audioContext||qualityBusy||mediaFailed&&failureKind!=='decode')return;
  if(!qualityMenu.hidden){var same=menuOwner===audioButton;hideQualityMenu(same);if(same){revealControls();return;}}
  clearOverlay();qualityMenu.hidden=false;menuOwner=audioButton;audioButton.setAttribute('aria-expanded','true');qualityMenu.setAttribute('aria-label','Выбор озвучки');
  var active=null;
  audioContext.page.items.forEach(function(choice){
    var b=document.createElement('button');b.textContent=choice.title;b.setAttribute('aria-pressed',String(choice.id===audioContext.id));
    if(choice.id===audioContext.id)active=b;
    b.onclick=function(){hideQualityMenu(true);if(choice.id!==audioContext.id)switchAudio(choice);else revealControls();};
    qualityMenu.appendChild(b);
  });
  (active||qualityMenu.firstChild).focus();
}
audioButton.onclick=showAudioMenu;
function say(message){status.textContent=message;}
function stopTimer(){if(timer!==null){clearTimeout(timer);timer=null;}}
function stop(){generation++;stopTimer();video.pause();video.removeAttribute('src');video.load();progress();}
function time(t){if(!isFinite(t)||t<0)return '0:00';var h=Math.floor(t/3600),m=Math.floor(t/60)%60,s=('0'+Math.floor(t%60)).slice(-2);return h?h+':'+('0'+m).slice(-2)+':'+s:m+':'+s;}
function progress(){var d=video.duration,t=video.currentTime;el('progress').value=isFinite(d)&&d>0?Math.min(1,t/d):0;el('clock').textContent=time(t)+' / '+time(d);}
var pauseKey='cinema-provider-paused-until', reviewKey='cinema-unrecorded-media-review';
var failureKind=null, failurePosition=0, reviewRequired=false, unrecordedInTab=false, recording=false;
var reviewNotice='Повтор заблокирован. Проверьте ответ видео в Network; точный срок ожидания неизвестен.';
function localReviewPending(){
  try{return unrecordedInTab||window.localStorage.getItem(reviewKey)==='pending';}catch(e){return unrecordedInTab;}
}
function requireReview(){
  reviewRequired=true;unrecordedInTab=true;
  try{window.localStorage.setItem(reviewKey,'pending');}catch(e){}
}
function recordReview(done){
  if(recording)return;
  recording=true;
  function finish(ok){
    recording=false;
    if(ok){
      unrecordedInTab=false;
      try{window.localStorage.removeItem(reviewKey);}catch(e){}
    }
    done(ok);
  }
  if(window.fetch){
    window.fetch('/media-failure',{method:'POST',headers:{'X-Cinema-Action':'media-failure'},keepalive:true})
      .then(function(response){finish(response.ok);},function(){finish(false);});
  }else{
    var note=new XMLHttpRequest();note.open('POST','/media-failure');note.setRequestHeader('X-Cinema-Action','media-failure');note.timeout=5000;
    note.onerror=note.ontimeout=function(){finish(false);};
    note.onload=function(){finish(note.status===200);};note.send();
  }
}
function pauseUntil(){
  try{var saved=Number(window.localStorage.getItem(pauseKey));if(isFinite(saved)&&saved>blockedUntil)blockedUntil=saved;}catch(e){}
  return blockedUntil;
}
function rememberPause(seconds){
  blockedUntil=Math.max(pauseUntil(),Date.now()+1000*seconds);
  try{window.localStorage.setItem(pauseKey,String(blockedUntil));}catch(e){}
}
function pauseNotice(){var left=Math.max(1,Math.ceil((pauseUntil()-Date.now())/1000));return 'Запросы приостановлены: осталось '+(left<60?left+' сек.':Math.ceil(left/60)+' мин.');}
function haltPrivatePlayback(){
  if(!item||mediaFailed)return;
  hideQualityMenu(false);mediaFailed=true;failureKind='blocked';failurePosition=returnTime||video.currentTime||0;stop();
  el('retry').disabled=true;el('toggle').disabled=true;el('source').disabled=true;audioButton.disabled=true;
  clearOverlay();
}
function mediaFailure(message,kind){
  if(privateMode&&!mediaFailed){
    haltPrivatePlayback();
    failureKind=kind||'unknown';
    if(failureKind==='decode'){
      el('source').disabled=false;refreshAudioButton();
      say(message+' Ошибка декодирования. Выберите другое качество.');
      return;
    }
    requireReview();
    message+=' '+reviewNotice;
    recordReview(function(ok){if(!ok&&item&&mediaFailed)say(message+' Запись не подтверждена сервером; обновите страницу для сохранения паузы.');});
  }
  clearOverlay();say(message);
}
function nativeFailureKind(){var code=video.error?video.error.code:0;return code===3?'decode':code===2?'network':'unknown';}
function play(){
  if(mediaFailed)return;
  var run=generation;
  function failed(error){
    if(!item||run!==generation)return;
    stopTimer();
    if(error&&error.name==='NotAllowedError'){
      clearOverlay();el('toggle').textContent='Играть';el('toggle').focus();say('Браузер заблокировал автозапуск. Нажмите «Играть».');return;
    }
    mediaFailure('Не удалось начать воспроизведение.',nativeFailureKind());
  }
  try{var pending=video.play();if(pending&&pending.catch)pending.catch(failed);}catch(error){failed(error);}
}
function start(index,resume){if(privateMode&&(reviewRequired||localReviewPending()||Date.now()<pauseUntil())){clearOverlay();say(reviewRequired||localReviewPending()?reviewNotice:pauseNotice());return;}stop();mediaFailed=false;failureKind=null;el('source').disabled=false;el('retry').disabled=false;el('toggle').disabled=false;source=index;returnTime=resume||0;var run=generation;el('source').textContent=item.sources[index].label;el('source').setAttribute('aria-label',(catalogMode?'Качество: ':'Формат: ')+item.sources[index].label);say('Подключение…');video.src=item.sources[index].url;timer=setTimeout(function(){if(item&&run===generation){mediaFailure('Нет начала воспроизведения.');}},15000);play();}
function manualMedia(action,allowFailure){
  if(!item||mediaFailed&&!allowFailure)return;
  if(!privateMode){action();return;}
  var run=generation;
  requestPage('/media-ready',function(){if(item&&run===generation&&(!mediaFailed||allowFailure))action();},function(message){if(item&&run===generation)say(message);},true);
}
function seek(delta){
  if(!isFinite(video.duration)||video.duration<=0)return;
  manualMedia(function(){try{video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+delta));}catch(e){}});
}
function toggle(){if(video.paused)manualMedia(play);else video.pause();}
function close(){var skip=autoQualityPage&&currentPage===autoQualityPage;autoQualityPage=null;hideQualityMenu(false);item=null;audioContext=null;audioButton.hidden=true;qualityBusy=false;qualityChoices=[];activeQualityId=null;clearOverlay();stop();returnTime=0;playback.hidden=true;catalog.hidden=false;if(skip&&(history.length||retained(homePage)&&currentPage!==homePage)){restoreLocalPage();return;}if(selected)selected.focus();}
function open(entry,button,voice){audioContext=voice||null;mediaFailed=false;failureKind=null;failurePosition=0;el('retry').disabled=false;el('toggle').disabled=false;el('source').disabled=false;activeQualityId=entry.id;qualityChoices=catalogMode&&currentPage?rankedQualities(currentPage):[];hideQualityMenu(false);el('source').hidden=entry.sources.length<2&&qualityChoices.length<2;item=entry;refreshAudioButton();clearOverlay();selected=button;catalog.hidden=true;playback.hidden=false;el('title').textContent=entry.title;el('toggle').focus();start(0,0);}
video.addEventListener('loadedmetadata',function(){if(item&&returnTime&&isFinite(video.duration)){try{video.currentTime=Math.min(returnTime,Math.max(0,video.duration-.25));}catch(e){}returnTime=0;}progress();});
video.addEventListener('timeupdate',progress);
video.addEventListener('playing',function(){if(item&&!(privateMode&&mediaFailed)){mediaFailed=false;el('retry').disabled=false;el('toggle').disabled=false;stopTimer();say('Воспроизводится');el('toggle').textContent='Пауза';el('source').disabled=false;revealControls();}});
video.addEventListener('pause',function(){el('toggle').textContent='Играть';clearOverlay();});
video.addEventListener('waiting',function(){if(item){clearOverlay();say('Буферизация…');}});
video.addEventListener('ended',function(){if(item){clearOverlay();say('Видео завершено.');}});
video.addEventListener('error',function(){if(item&&video.getAttribute('src')){stopTimer();var code=video.error?video.error.code:0;mediaFailure('Ошибка видео: '+(code||'?')+'.',nativeFailureKind());}});
el('toggle').onclick=toggle;el('backward').onclick=function(){seek(-10);};el('forward').onclick=function(){seek(10);};el('retry').onclick=function(){manualMedia(function(){start(source,returnTime||video.currentTime);});};function switchQuality(next){
  if(!item||mediaFailed&&failureKind!=='decode'||qualityBusy)return;
  var previousItem=item,requestGeneration=generation,position=mediaFailed?failurePosition:returnTime||video.currentTime;
  qualityBusy=true;el('source').disabled=true;refreshAudioButton();clearOverlay();say('Подключаем '+next.title+'…');
  requestPage('/catalog/play/'+next.id,function(newItem){
    if(item!==previousItem)return;
    qualityBusy=false;refreshAudioButton();
    if(generation!==requestGeneration){el('source').disabled=mediaFailed&&failureKind!=='decode';return;}
    el('source').disabled=false;
    if(!mediaFailed)position=returnTime>0?returnTime:(isFinite(video.currentTime)?video.currentTime:position);
    activeQualityId=next.id;item=newItem;start(0,position);
  },function(message){
    if(item!==previousItem)return;
    qualityBusy=false;refreshAudioButton();el('source').disabled=mediaFailed&&failureKind!=='decode';
    if(generation!==requestGeneration)return;
    say(message);clearOverlay();
  });
}
function switchAudio(choice){
  if(!item||!audioContext||qualityBusy||mediaFailed&&failureKind!=='decode')return;
  var previousItem=item,previousContext=audioContext,requestGeneration=generation,position=mediaFailed?failurePosition:returnTime||video.currentTime;
  function active(){return item===previousItem&&audioContext===previousContext&&generation===requestGeneration;}
  function finish(message){
    if(item!==previousItem||audioContext!==previousContext)return;
    qualityBusy=false;refreshAudioButton();el('source').disabled=mediaFailed&&failureKind!=='decode';
    if(message&&active()){say(message);clearOverlay();}
  }
  qualityBusy=true;refreshAudioButton();el('source').disabled=true;clearOverlay();say('Подключаем озвучку…');
  requestPage('/catalog/page/'+choice.id,function(next){
    if(!active()){finish();return;}
    var best=bestQuality(next);
    if(!best){finish('Для этой озвучки требуется дополнительный выбор.');return;}
    requestPage('/catalog/play/'+best.id,function(newItem){
      if(!active()){finish();return;}
      if(!mediaFailed)position=returnTime>0?returnTime:(isFinite(video.currentTime)?video.currentTime:position);
      audioContext={page:previousContext.page,id:choice.id};
      qualityChoices=rankedQualities(next);activeQualityId=best.id;item=newItem;qualityBusy=false;
      el('source').hidden=newItem.sources.length<2&&qualityChoices.length<2;
      start(0,position);refreshAudioButton();if(el('source').hidden&&!audioButton.hidden)audioButton.focus();
    },finish,true);
  },finish,true);
}
el('source').onclick=function(){
  if(!item||mediaFailed&&failureKind!=='decode'||qualityBusy)return;
  if(catalogMode&&qualityChoices.length>1){showQualityMenu();return;}
  manualMedia(function(){start((source+1)%item.sources.length,mediaFailed?failurePosition:returnTime||video.currentTime);},mediaFailed&&failureKind==='decode');
};el('back').onclick=close;
playback.addEventListener('mousemove',revealControls);video.addEventListener('click',revealControls);overlay.addEventListener('focusin',revealControls);
document.addEventListener('keydown',function(e){var k=e.key,c=e.keyCode;
  if(item&&!qualityMenu.hidden){
    if(k==='Escape'||k==='Backspace'||k==='BrowserBack'||k==='GoBack'||c===461||c===10009){e.preventDefault();hideQualityMenu(true);revealControls();return;}
    if(k==='Enter'||c===13){e.preventDefault();if(!e.repeat&&qualityMenu.contains(document.activeElement))document.activeElement.click();return;}
    if(k==='ArrowLeft'||k==='ArrowRight'||k==='ArrowUp'||k==='ArrowDown'||[37,38,39,40].indexOf(c)>=0){
      e.preventDefault();var choices=Array.prototype.slice.call(qualityMenu.children),at=choices.indexOf(document.activeElement),step=k==='ArrowLeft'||k==='ArrowUp'||c===37||c===38?-1:1;
      choices[(Math.max(0,at)+step+choices.length)%choices.length].focus();return;
    }
  }
  if(item&&overlay.classList.contains('controls-hidden')&&(k==='Enter'||k==='ArrowDown'||k==='ArrowUp'||k==='ArrowLeft'||k==='ArrowRight'||[13,37,38,39,40].indexOf(c)>=0)){e.preventDefault();revealControls();el('toggle').focus();return;}if(item)revealControls();if((k==='Enter'||c===13)&&document.activeElement&&document.activeElement.tagName==='BUTTON'){e.preventDefault();if(!e.repeat)document.activeElement.click();return;}if(!item)return;if(k==='Escape'||k==='Backspace'||k==='BrowserBack'||k==='GoBack'||c===461||c===10009){e.preventDefault();close();return;}if(k==='ArrowLeft'||k==='ArrowRight'||c===37||c===39){e.preventDefault();var active=buttons.filter(function(b){return !b.hidden&&!b.disabled;});var pos=active.indexOf(document.activeElement);active[(Math.max(0,pos)+(k==='ArrowLeft'||c===37?-1:1)+active.length)%active.length].focus();}else if(k==='MediaPlayPause'||c===179||c===10252){e.preventDefault();toggle();}else if(k==='MediaFastForward'||c===417){e.preventDefault();seek(10);}else if(k==='MediaRewind'||c===412){e.preventDefault();seek(-10);}});
var currentPage=null,history=[],busy=false,blockedUntil=0, renderedPage=null, renderedCards=[];
var search=document.createElement('input'), backPage=document.createElement('button'), categoriesButton=document.createElement('button'), heading=catalog.querySelector('section h2');
categoriesButton.textContent='Категории';categoriesButton.hidden=true;categoriesButton.className='category-launch';
search.maxLength=100;search.type='search';search.placeholder='Найти фильм или сериал';search.setAttribute('aria-label','Поиск по Filmix');search.hidden=true;
backPage.textContent='Назад';backPage.hidden=true;
heading.parentNode.insertBefore(categoriesButton,el('titles'));heading.parentNode.insertBefore(backPage,el('titles'));heading.parentNode.insertBefore(search,el('titles'));
function catalogSay(text){el('catalog-status').textContent=text;}
var retainedPages=null, homePage=null, searchRevision=0, failedPosters=new Set();
var searchTimer=null, queuedSearch=null, searchInFlight=false, composingSearch=false, afterSearch=null;
var SEARCH_DELAY=800, SEARCH_MIN=3;
function cancelSearch(){
  searchRevision++;queuedSearch=null;afterSearch=null;
  if(searchTimer!==null){clearTimeout(searchTimer);searchTimer=null;}
}
function afterActiveSearch(action){
  cancelSearch();
  // No second portal operation while a search is running. Honor the user's latest action after success.
  if(searchInFlight){afterSearch=action;catalogSay('Загрузка…');return;}
  action();
}
function retained(page){return page&&(!retainedPages||retainedPages.indexOf(page.pageId)>=0);}
function rememberPage(page,id,query){
  if(!retained(page))return;
  history.push({page:page,id:id,query:query});
  if(history.length>32)history.shift();
}
function restoreLocalPage(){
  var previous=history.pop();
  if(previous){renderPage(previous.page,previous.id,previous.query);return;}
  if(retained(homePage)){renderPage(homePage);return;}
  // A replacement session can invalidate even Home. Fetch it only on an explicit Back.
  currentPage=null;renderedPage=null;renderedCards=[];el('titles').textContent='';
  cancelSearch();search.hidden=categoriesButton.hidden=true;
  backPage.textContent='К списку фильмов';backPage.hidden=false;backPage.focus();
}
function requestPage(path,done,onFail,quiet){
  function report(message){if(!quiet)catalogSay(message);if(onFail)onFail(message);}
  if(busy||bindingBusy){report('Запрос уже выполняется.');return;}
  if(reviewRequired||localReviewPending()){report(reviewNotice);return;}
  if(Date.now()<pauseUntil()){report(pauseNotice());return;}
  busy=true;if(!quiet)catalogSay('Загрузка…');
  var req=new XMLHttpRequest();req.open('GET',path);req.timeout=30000;
  function failed(){busy=false;report('Не удалось загрузить. Повторите позже.');}
  req.onerror=failed;req.ontimeout=failed;
  req.onload=function(){
    busy=false;
    try{
      var body=JSON.parse(req.responseText);
      if(Array.isArray(body.retainedPageIds)){
        retainedPages=body.retainedPageIds;
        history=history.filter(function(h){return retained(h.page);});
        if(req.status===404&&!retained(currentPage))restoreLocalPage();
      }
      if(req.status===503&&body.reviewRequired){reviewRequired=true;if(item){haltPrivatePlayback();say(reviewNotice);}report(reviewNotice);return;}
      if(req.status===429||req.status===503&&body.retryAfter){rememberPause(Number(body.retryAfter)||3600);if(item){haltPrivatePlayback();say(pauseNotice());}report(pauseNotice());return;}
      if(req.status!==200){report(body.error||'Недоступно.');return;}
      done(body);
    }catch(e){failed();}
  };req.send();
}
function renderPage(page,focusId,query){
  currentPage=page;heading.textContent=page.title;backPage.textContent='Назад';
  backPage.hidden=!history.length&&(!retained(homePage)||page===homePage);categoriesButton.hidden=page.kind==='sections';search.hidden=page.kind!=='films'&&page.kind!=='browse';search.value=typeof query==='string'?query:(page.searchQuery||'');
  var titles=el('titles');titles.className=page.kind==='films'||page.kind==='browse'?'film-grid':'option-list';
  // The provider's search results can include aliases and translated titles. Do not filter them again by the submitted term.
  var filter=page.searchQuery&&search.value.trim()===page.searchQuery?'':search.value.toLowerCase().replace(/ё/g,'е').trim();
  var shown=0,focus=null,firstVisible=null;
  if(renderedPage!==page){
    renderedPage=page;renderedCards=[];titles.textContent='';
    page.items.forEach(function(entry){
      var b=document.createElement('button');b.setAttribute('data-entry',entry.id);b.className='film-card';
      var key=entry.title.toLowerCase().replace(/ё/g,'е');
      b.hidden=Boolean(filter&&key.indexOf(filter)<0);
      if(entry.poster&&!failedPosters.has(entry.poster)&&!reviewRequired&&!localReviewPending()&&Date.now()>=pauseUntil()&&'loading' in HTMLImageElement.prototype){
        var img=document.createElement('img');
        img.className='film-poster';img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';
        // Never stretch tiny source thumbnails into a full-size poster.
        img.onload=function(){
          var small=img.naturalWidth<150||img.naturalHeight<200;
          b.classList.toggle('low-res-poster',small);
          if(small){img.style.width=img.naturalWidth+'px';img.style.height=img.naturalHeight+'px';}
          else{img.style.width='';img.style.height='';}
        };
        img.onerror=function(){
          // <img> cannot distinguish 429 from a missing image. Render text without another request.
          failedPosters.add(entry.poster);
          if(failedPosters.size>256)failedPosters.delete(failedPosters.values().next().value);
          img.hidden=true;b.classList.remove('has-poster','low-res-poster');
        };
        b.classList.add('has-poster');img.src=entry.poster;b.appendChild(img);
      }
      var info=document.createElement('div');info.className='film-info';b.appendChild(info);
      var title=document.createElement('strong');title.textContent=entry.title;info.appendChild(title);
      if(entry.description){var desc=document.createElement('span');desc.textContent=entry.description;info.appendChild(desc);}
      b.onclick=function(){afterActiveSearch(function(){selectCatalogEntry(page,entry,b);});};
      renderedCards.push({button:b,key:key,id:entry.id});titles.appendChild(b);
    });
  }
  renderedCards.forEach(function(card){
    var visible=!filter||card.key.indexOf(filter)>=0;
    card.button.hidden=!visible;
    if(visible){shown++;firstVisible=firstVisible||card.button;if(card.id===focusId)focus=card.button;}
  });
  catalogSay(page.kind==='films'||page.kind==='browse'?(shown?'Найдено: '+shown+' / '+page.items.length:'Ничего не найдено. Измените запрос.'):page.kind==='voices'?'Выберите озвучку':page.kind==='sections'?'Выберите категорию':'Выберите качество');
  if(focus)focus.focus();else if(document.activeElement!==search){if(firstVisible)firstVisible.focus();else if(!backPage.hidden)backPage.focus();}
}
function bestQuality(page){
  if(page.kind!=='quality'||!page.items.length||!page.items.every(function(c){return c.action==='play';}))return null;
  var best=rankedQualities(page)[0];return best&&qualityRank(best.title)?best:null;
}
function isVoicePage(page){return page.kind==='voices'&&page.audioChoices===true&&page.items.length>0&&page.items.every(function(c){return c.action==='page';});}
function selectCatalogEntry(page,entry,button){
  if(currentPage!==page||busy)return;
  var selection={};
  catalogSelection=selection;
  function active(){return catalogSelection===selection&&currentPage===page;}
  function finish(){if(catalogSelection===selection)catalogSelection=null;}
  function show(next){rememberPage(page,entry.id,search.value);renderPage(next);}
  if(entry.action==='play'){
    requestPage('/catalog/play/'+entry.id,function(videoItem){
      if(!active()){finish();return;}
      finish();catalogSay('Воспроизведение');open(videoItem,button);
    },finish);
    return;
  }
  function startQuality(next,voice,fallbackPage){
    if(!active()){finish();return;}
    var best=bestQuality(next);
    if(!best){finish();show(fallbackPage||next);return;}
    requestPage('/catalog/play/'+best.id,function(videoItem){
      if(!active()){finish();return;}
      finish();show(next);autoQualityPage=next;
      var bestButton=renderedCards.filter(function(c){return c.id===best.id;})[0];
      catalogSay('Воспроизведение');open(videoItem,bestButton?bestButton.button:button,voice);
    },function(message){
      if(!active()){finish();return;}
      finish();show(fallbackPage||next);catalogSay(message);
    },true);
  }
  requestPage('/catalog/page/'+entry.id,function(next){
    if(!active()){finish();return;}
    if(isVoicePage(next)){
      var first=next.items[0];
      requestPage('/catalog/page/'+first.id,function(qualities){
        startQuality(qualities,{page:next,id:first.id},next);
      },function(message){
        if(!active()){finish();return;}
        finish();show(next);catalogSay(message);
      },true);
      return;
    }
    startQuality(next,isVoicePage(page)?{page:page,id:entry.id}:null);
  },finish);
}
function goBack(){
  cancelSearch();
  if(catalogSelection){catalogSelection=null;catalogSay('Запуск отменён.');return;}
  if(busy&&!searchInFlight)return;
  if(!currentPage){requestPage('/catalog.json',function(data){homePage=data.page;renderPage(homePage);});return;}
  if(history.length||(currentPage!==homePage&&retained(homePage)))restoreLocalPage();
}
backPage.onclick=goBack;
categoriesButton.onclick=function(){afterActiveSearch(function(){if(!currentPage)return;requestPage('/catalog/categories',function(next){rememberPage(currentPage,null,search.value);renderPage(next);});});};
function flushSearch(){
  var pending=queuedSearch;
  if(!pending||!pending.ready||searchInFlight)return;
  queuedSearch=null;
  if(pending.revision!==searchRevision||pending.page!==currentPage||search.hidden||item||!bindPanel.hidden||bindingBusy)return;
  if(reviewRequired||localReviewPending()){catalogSay(reviewNotice);return;}
  if(Date.now()<pauseUntil()){catalogSay(pauseNotice());return;}
  if(busy){catalogSay('Запрос уже выполняется. Измените запрос после загрузки.');return;}
  searchInFlight=true;
  requestPage('/catalog/search?q='+encodeURIComponent(pending.term),function(next){
    searchInFlight=false;
    if(afterSearch){var action=afterSearch;afterSearch=null;action();return;}
    // Typing away and back to the in-flight term can reuse its result without a second request.
    var sameQueued=queuedSearch&&queuedSearch.revision===searchRevision&&queuedSearch.page===currentPage&&queuedSearch.term===pending.term;
    if(pending.page===currentPage&&(pending.revision===searchRevision||sameQueued)){
      cancelSearch();
      if(!pending.page.searchQuery)rememberPage(pending.page,null,pending.term);
      renderPage(next,null,pending.term);
    }
    // Only the latest NEW query may follow a successful request.
    flushSearch();
  },function(){
    searchInFlight=false;cancelSearch();
  });
}
function scheduleSearch(){
  cancelSearch();
  if(!currentPage||search.hidden||item)return;
  var term=search.value.trim();
  if(!term&&currentPage.searchQuery){
    var previous=history.pop();
    if(previous&&retained(previous.page))renderPage(previous.page,null,'');
    else if(retained(homePage))renderPage(homePage,null,'');
    else renderPage(currentPage,null,'');
    return;
  }
  renderPage(currentPage,null,search.value);
  if(composingSearch)return;
  if(reviewRequired||localReviewPending()){catalogSay(reviewNotice);return;}
  if(Date.now()<pauseUntil()){catalogSay(pauseNotice());return;}
  if(term.length<SEARCH_MIN){if(term)catalogSay('Введите минимум 3 символа для поиска по Filmix.');return;}
  if(term===currentPage.searchQuery)return;
  var pending={term:term,revision:searchRevision,page:currentPage,ready:false};
  queuedSearch=pending;
  searchTimer=setTimeout(function(){
    searchTimer=null;
    if(queuedSearch!==pending)return;
    pending.ready=true;flushSearch();
  },SEARCH_DELAY);
  catalogSay('Поиск…');
}
search.addEventListener('compositionstart',function(){composingSearch=true;cancelSearch();});
search.addEventListener('compositionend',function(){composingSearch=false;scheduleSearch();});
search.oninput=scheduleSearch;
search.addEventListener('keydown',function(e){if(e.key==='Enter'||e.keyCode===13){e.preventDefault();}});
document.addEventListener('keydown',function(e){
  if(e.defaultPrevented||!catalogMode||item||!bindPanel.hidden)return;
  var k=e.key,c=e.keyCode;
  if(k==='Escape'||k==='BrowserBack'||k==='GoBack'||c===461||c===10009||(k==='Backspace'&&document.activeElement!==search)){e.preventDefault();goBack();return;}
  if(document.activeElement===search&&(k==='ArrowLeft'||k==='ArrowRight'))return;
  var horizontal=k==='ArrowLeft'||k==='ArrowRight'||c===37||c===39,vertical=k==='ArrowUp'||k==='ArrowDown'||c===38||c===40;
  if(!horizontal&&!vertical)return;
  var candidates=[bindButton,categoriesButton,backPage,search].concat(Array.prototype.slice.call(el('titles').children)).filter(function(b){return !b.hidden;});
  var from=document.activeElement;if(candidates.indexOf(from)<0){if(candidates.length)candidates[0].focus();return;}
  var r=from.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,best=null,score=Infinity;
  var sign=k==='ArrowLeft'||k==='ArrowUp'||c===37||c===38?-1:1;
  candidates.forEach(function(b){if(b===from)return;var q=b.getBoundingClientRect(),dx=q.left+q.width/2-x,dy=q.top+q.height/2-y;
    var primary=(horizontal?dx:dy)*sign,secondary=Math.abs(horizontal?dy:dx);
    if(primary<=1)return;var value=primary+secondary*3;if(value<score){score=value;best=b;}});
  if(best){e.preventDefault();best.focus();}
});
// Binding stays in the private browser session. No automatic registration or polling.
var bindButton=document.createElement('button'),bindPanel=document.createElement('section'),bindMessage=document.createElement('p'),bindCode=document.createElement('strong'),bindLink=document.createElement('a'),bindConfirm=document.createElement('button'),bindCancel=document.createElement('button'),bindingBusy=false;
bindButton.textContent='Привязка Filmix';bindButton.hidden=true;bindButton.className='bind-launch';
bindPanel.hidden=true;bindPanel.className='binding-panel';
bindPanel.setAttribute('aria-label','Привязка устройства');
bindCode.className='binding-code';bindCode.hidden=true;
bindLink.textContent='Открыть Filmix';bindLink.target='_blank';bindLink.rel='noopener noreferrer';bindLink.hidden=true;
bindConfirm.textContent='Я ввёл код';bindConfirm.hidden=true;bindCancel.textContent='Закрыть';
bindPanel.appendChild(bindMessage);bindPanel.appendChild(bindCode);bindPanel.appendChild(bindLink);bindPanel.appendChild(bindConfirm);bindPanel.appendChild(bindCancel);
catalog.querySelector('header').appendChild(bindButton);heading.parentNode.insertBefore(bindPanel,heading);
function showBinding(message){bindPanel.hidden=false;bindMessage.textContent=message;}
function bindingAction(action){
  if(bindingBusy||busy)return;
  if(action!=='cancel'&&(reviewRequired||localReviewPending()||Date.now()<pauseUntil())){catalogSay(reviewRequired||localReviewPending()?reviewNotice:pauseNotice());return;}
  bindingBusy=true;bindButton.disabled=bindConfirm.disabled=bindCancel.disabled=true;
  if(action!=='cancel')showBinding('Проверяем привязку…');
  var req=new XMLHttpRequest();req.open('POST','/binding/'+action);req.setRequestHeader('X-Cinema-Action','bind');req.timeout=30000;
  function finish(){bindingBusy=false;bindButton.disabled=bindConfirm.disabled=bindCancel.disabled=false;}
  function fail(){finish();if(action!=='cancel')showBinding('Привязка недоступна. Повторите позже.');}
  req.onerror=fail;req.ontimeout=fail;
  req.onload=function(){finish();try{
    var data=JSON.parse(req.responseText);
    if(action==='cancel'){bindPanel.hidden=true;bindButton.focus();return;}
    if(req.status===503&&data.reviewRequired)reviewRequired=true;
    if(req.status===429||req.status===503&&data.retryAfter)rememberPause(Number(data.retryAfter)||3600);
    if(req.status!==200){bindCode.hidden=bindLink.hidden=bindConfirm.hidden=true;showBinding(data.error||'Привязка недоступна.');return;}
    if(data.state==='challenge'){
      showBinding('Введите этот код в своём аккаунте Filmix, затем подтвердите здесь.');
      bindCode.textContent=data.code;bindCode.hidden=false;
      bindLink.href=data.activationPage;bindLink.hidden=false;bindConfirm.hidden=false;bindConfirm.focus();
    }else if(data.state==='catalog-available'){
      bindCode.hidden=bindLink.hidden=bindConfirm.hidden=true;
      showBinding('Каталог доступен. Текущая авторизация не изменена.');
      bindCancel.focus();
    }else if(data.state==='active'){
      bindCode.hidden=bindLink.hidden=bindConfirm.hidden=true;
      showBinding('Устройство привязано. Загружаем каталог…');
      window.location.reload();
    }
  }catch(e){fail();}};req.send();
}
bindButton.onclick=function(){afterActiveSearch(function(){bindingAction('begin');});};
bindConfirm.onclick=function(){bindingAction('confirm');};
bindCancel.onclick=function(){bindPanel.hidden=true;bindButton.focus();bindingAction('cancel');bindPanel.hidden=true;};
bindPanel.addEventListener('keydown',function(e){var k=e.key;if(k==='Escape'||k==='BrowserBack'||e.keyCode===461||e.keyCode===10009){e.preventDefault();bindCancel.click();return;}if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].indexOf(k)<0)return;var controls=[bindLink,bindConfirm,bindCancel].filter(function(b){return !b.hidden&&!b.disabled;});if(!controls.length)return;e.preventDefault();var pos=controls.indexOf(document.activeElement);controls[(Math.max(0,pos)+(k==='ArrowLeft'||k==='ArrowUp'?-1:1)+controls.length)%controls.length].focus();});
var bindStatus=new XMLHttpRequest();bindStatus.open('GET','/binding/status');bindStatus.onload=function(){if(bindStatus.status===200)bindButton.hidden=false;};bindStatus.send();
var xhr=new XMLHttpRequest();xhr.open('GET','/catalog.json');xhr.timeout=45000;
function failure(){el('catalog-status').textContent='Каталог недоступен. Перезагрузите страницу.';}
xhr.onerror=failure;xhr.ontimeout=failure;
xhr.onload=function(){
  if(xhr.status===429||xhr.status===503){try{var limit=JSON.parse(xhr.responseText);if(xhr.status===503&&limit.reviewRequired){reviewRequired=true;catalogSay(reviewNotice);return;}if(xhr.status===503&&!limit.retryAfter){failure();return;}rememberPause(Number(limit.retryAfter)||3600);catalogSay(pauseNotice());}catch(e){failure();}return;}
  if(xhr.status!==200)return failure();
  try{
    var data=JSON.parse(xhr.responseText);
    privateMode=privateMode||data.provider==='filmix-catalog'||data.provider==='filmix-preview';
    if(data.provider==='filmix-catalog'){
      catalogMode=true;catalog.classList.add('cinema-catalog');catalog.querySelector('h1').textContent='Кинотеатр';catalog.querySelector('header p').textContent='Выберите фильм';homePage=data.page;renderPage(homePage);return;
    }
    data.items.forEach(function(entry){
      var b=document.createElement('button');b.textContent=entry.title+' · '+entry.description;
      b.onclick=function(){if(privateMode)requestPage('/media-ready',function(){open(entry,b);});else open(entry,b);};
      el('titles').appendChild(b);
    });
    el('catalog-status').textContent=privateMode?'Приватная проверка воспроизведения · Filmix':'Только открытый тестовый материал. Filmix не подключён.';
    if(el('titles').firstChild)el('titles').firstChild.focus();
  }catch(e){failure();}
};
window.addEventListener('storage',function(event){
  if(!privateMode)return;
  if(event.key===reviewKey&&event.newValue==='pending'){
    cancelSearch();reviewRequired=true;catalogSay(reviewNotice);
    if(item){haltPrivatePlayback();say(reviewNotice);}
    return;
  }
  if(event.key!==pauseKey||Date.now()>=pauseUntil())return;
  cancelSearch();catalogSay(pauseNotice());
  if(item&&!mediaFailed){haltPrivatePlayback();say(pauseNotice());}
});
if(privateMode&&localReviewPending()){
  reviewRequired=true;catalogSay(reviewNotice);
  recordReview(function(ok){if(!ok)catalogSay(reviewNotice+' Запись не подтверждена сервером.');});
}else if(privateMode&&Date.now()<pauseUntil())catalogSay(pauseNotice());else xhr.send();
}());
