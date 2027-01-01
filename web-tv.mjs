import { createScroll } from './web-scroll.mjs';
import { midnight as theme } from './theme.mjs';

export function searchWebChannels(groups, query) {
  function normalize(value) {
    var s=String(value||'');
    return (s.normalize?s.normalize('NFKC'):s).toLowerCase().replace(/ё/g,'е').trim();
  }
  var words=normalize(query).split(/\s+/).filter(Boolean), seen=Object.create(null), matches=[];
  if(!words.length)return matches;
  groups.forEach(function(group){
    group.channels.forEach(function(c){
      if(seen[c.id])return;
      seen[c.id]=true;
      var name=normalize(c.name);
      if(words.every(function(w){return name.indexOf(w)!==-1;}))matches.push(c);
    });
  });
  return matches;
}
export function keyboardColumn(rows, row, col, nextRow) {
  var max=0;
  for(var i=0;i<rows.length-1;i++)max=Math.max(max,rows[i].length);
  function center(r,c){
    var length=rows[r].length, columns=r===rows.length-1?length:max;
    return .5+(c+.5-length/2)/columns;
  }
  var x=center(row,col), best=0;
  for(var j=1;j<rows[nextRow].length;j++){
    if(Math.abs(center(nextRow,j)-x)<Math.abs(center(nextRow,best)-x))best=j;
  }
  return best;
}
export function sortWebChannels(channels, mode, recent) {
  var rank=Object.create(null);
  (recent||[]).forEach(function(id,i){if(rank[id]===undefined)rank[id]=i;});
  var collator;
  try {collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});} catch(e) {}
  function number(c){return typeof c.number==='number'&&isFinite(c.number)?c.number:Infinity;}
  return channels.map(function(c,i){return {c:c,i:i};}).sort(function(a,b){
    var diff=0;
    if(mode==='alpha')diff=collator?collator.compare(a.c.name,b.c.name):String(a.c.name).toLowerCase().localeCompare(String(b.c.name).toLowerCase());
    else if(mode==='number')diff=number(a.c)-number(b.c);
    else diff=(rank[a.c.id]===undefined?Infinity:rank[a.c.id])-(rank[b.c.id]===undefined?Infinity:rank[b.c.id]);
    return diff||a.i-b.i;
  }).map(function(item){return item.c;});
}
function client(createScroll, searchWebChannels, keyboardColumn, sortWebChannels, startupTimeoutMs) {
  'use strict';
  var $ = function(id) { return document.getElementById(id); };
  var list = $('list'), layer = $('rows'), guide = $('guide'), video = $('video');
  var lastOffset=-1; var groups = [], entries = [], scroll, groupIndex = 0, mode = 'loading', selected = 0, slots = [], rowHeight = 1, visible = 8, lastGuide = '', lastKey = 0, held = 0, raf = 0, playSerial = 0;
  var recent=[], sortMode='recent', loginIndex=0, loginBusy=false;
  var headerIndex=-1, searchOrigin=null, searchResults=false, query='', language='ru', keyRow=0, keyCol=0, resultFocus=-1, matches=[], keyboardRows=[];
  var barTimer = 0, playing = null, infoOpen = false, favoritePending = false, infoSerial = 0;
  var stream = null, hiddenPlayer=false, blurredPlayer=null;
  var overlayOpen=false, overlayTuning=false, overlayControls=false;
  var overlayTick=30*60000, overlayHorizon=6*overlayTick, axisStart=NaN, axisMarker=-1, axisFormat;
  try {axisFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Riga',hour:'2-digit',minute:'2-digit',hour12:false});} catch(e) {}
  var guideOffset=0, nextGuideRefresh=Infinity, guideRefreshing=false, lastGuideSignature='';
  function guideNow(){return Date.now()+guideOffset;}
  function syncGuideClock(timestamp,startedAt){
    var now=Date.now(), elapsed=now-startedAt;
    // Do not roll back the guide clock with a response suspended in transit.
    if(typeof timestamp==='number'&&isFinite(timestamp)&&elapsed>=0&&elapsed<=5000)
      guideOffset=timestamp+elapsed/2-now;
  }
  // Work from the loaded programme plus five upcoming items; no request at show boundaries.
  function guideAt(item,now){
    var current=item.programme, upcoming=item.next||[];
    if(current&&typeof current.start!=='number')return {programme:current,next:upcoming};
    var schedule=(current?[current]:[]).concat(upcoming), programme=null, next=[];
    schedule.forEach(function(p){
      if(typeof p.start!=='number'||typeof p.stop!=='number'||p.stop<=now)return;
      if(p.start<=now&&!programme)programme={title:p.title,time:p.time,description:p.description,
        progress:Math.max(0,Math.min(1,(now-p.start)/(p.stop-p.start)))};
      else if(p.start>now)next.push(p);
    });
    return {programme:programme,next:next};
  }
  function applyGuide(item,fresh){
    if(!item||!fresh||fresh.guideAvailable===false)return;
    if(typeof item.guideUpdatedAt==='number'&&typeof fresh.guideUpdatedAt==='number'&&fresh.guideUpdatedAt<item.guideUpdatedAt)return;
    item.programme=fresh.programme;item.next=fresh.next;item.guideUpdatedAt=fresh.guideUpdatedAt;
  }
  function repaintGuide(){
    if((mode==='channels'||overlayOpen)&&scroll&&!held)render(scroll.frame(performance.now()));
    if(playing&&mode==='player'){
      var p=guideAt(playing,guideNow()).programme;
      var title=p?p.title:'';
      if($('player-programme').textContent!==title)$('player-programme').textContent=title;
      if(infoOpen)paintInfo();
    }
  }
  function refreshGuide(){
    if(guideRefreshing||document.hidden||!groups.length||mode==='loading'||mode==='login'||mode==='load-error'
      || Date.now()<nextGuideRefresh)return;
    guideRefreshing=true;
    var startedAt=Date.now();
    nextGuideRefresh=startedAt+300000;
    api('/msx/web-tv/catalog',{timeout:15000}).then(function(data){
      if(!Array.isArray(data.groups))return;
      syncGuideClock(data.guideUpdatedAt,startedAt);
      if(data.guideAvailable===false)return;
      var byId=Object.create(null);
      data.groups.forEach(function(g){g.channels.forEach(function(c){byId[c.id]=c;});});
      // Preserve list identity, order, remote focus, favorites and the active stream.
      groups.forEach(function(g){g.channels.forEach(function(c){applyGuide(c,byId[c.id]);});});
      if(playing)applyGuide(playing,byId[playing.id]);
      repaintGuide();
    }).catch(function(){/* Old schedule remains usable until each programme expires. */}).then(function(){guideRefreshing=false;});
  }
  function guideTick(){if(document.hidden)return;repaintGuide();refreshGuide();}

  function showPlayerBar() {
    if(infoOpen||overlayOpen)return;
    clearTimeout(barTimer);
    $('playerbar').hidden=false;
    if(!stream||!stream.failed)barTimer=setTimeout(function(){if(mode==='player')$('playerbar').hidden=true;},4000);
  }
  var launchedFromMsx = /(?:^|[?&])from=msx(?:&|$)/.test(location.search);
  var history=window.history, initialState=history.state;
  var canExit=initialState&&initialState.heysmartTv ? initialState.canExit : history.length>1;
  if(!initialState||!initialState.heysmartTv)history.replaceState({heysmartTv:'entry',canExit:canExit},'');
  function keepBackInApp() {
    // webOS can turn Back into history traversal instead of a key event.
    if(history.state&&history.state.heysmartTv==='entry')history.pushState({heysmartTv:'view',canExit:canExit},'');
  }
  function hasInnerView() { return headerIndex>=0||mode==='channels'||mode==='search'||mode==='player'; }
  var status = function(message) { $('status').textContent = message || ''; };
  function checkStatus(code) {
    if(code>=200&&code<300)return;
    var error=new Error(code===401?'Войдите в профиль':'Ошибка сервера: '+code);
    error.status=code;
    throw error;
  }
  function api(path, options) {
    options=options||{};options.credentials='same-origin';
    if(!options.timeout&&typeof window.fetch==='function')return window.fetch(path,options).then(function(r){
      checkStatus(r.status);
      return r.json();
    });
    return new Promise(function(resolve,reject){
      var request=new XMLHttpRequest(), headers=options.headers||{};
      request.open(options.method||'GET',path);
      Object.keys(headers).forEach(function(name){request.setRequestHeader(name,headers[name]);});
      request.timeout=options.timeout||15000;
      request.onload=function(){
        try {checkStatus(request.status);resolve(JSON.parse(request.responseText));}
        catch(error){reject(error);}
      };
      request.onerror=function(){reject(new Error('Не удалось подключиться к серверу.'));};
      request.ontimeout=function(){reject(new Error('Сервер не ответил вовремя.'));};
      request.send(options.body||null);
    });
  }
  function stopHold() { if (scroll) scroll.up(0); held = 0; }
  function showMode(next) {
    closeOverlay();mode = next; stopHold(); clearTimeout(barTimer); closeInfo(); leaveHeader();
    $('search-screen').hidden=next!=='search';
    $('sort-controls').hidden=next!=='channels';
    paintSort();
    $('browser').className = next==='groups'?'category-mode':'channel-mode';
    $('login').hidden = next !== 'login';
    $('loading').hidden=next!=='loading'&&next!=='load-error';
    $('loading-message').textContent=next==='load-error'?'Не удалось загрузить телевидение':'Загрузка телевидения…';
    $('loading-retry').hidden=next!=='load-error';
    $('search-open').hidden=next==='loading'||next==='load-error'||next==='login';
    $('browser').hidden = next !== 'groups' && next !== 'channels';
    $('player').hidden = next !== 'player';
    if(hasInnerView())keepBackInApp();
    if(next==='login'){loginIndex=0;focusLogin(0);}
  }
  function channelEntries(){return sortWebChannels(searchResults?matches:(groups[groupIndex]||{channels:[]}).channels,sortMode,recent);}
  function showList(next, index, selectedId) {
    showMode(next); paintList(next,index,selectedId);
  }
  function listMode(){return overlayOpen?'channels':mode;}
  function paintList(next,index,selectedId){
    entries = next === 'groups' ? groups : channelEntries();
    if(next==='channels'&&selectedId){
      for(var i=0;i<entries.length;i++){
        if(entries[i].id===selectedId){index=i;break;}
      }
    }
    $('heading').textContent = overlayOpen ? 'Телепрограмма' : next === 'groups' ? 'Категории' : searchResults ? 'Поиск: '+query : groups[groupIndex].name;
    lastGuide = ''; selected = 0; slots.forEach(function(slot){slot.key='';});
    $('overlay-empty').hidden=!overlayOpen||entries.length>0;
    measure(); scroll = createScroll(entries.length, visible); scroll.jump(index || 0);
    render(scroll.frame(performance.now()));
  }
  function openOverlay(){
    if(mode!=='player'||!playing||overlayOpen||!stream||stream.failed)return;
    stopHold();closeInfo();clearTimeout(barTimer);$('playerbar').hidden=true;
    overlayOpen=true;overlayTuning=false;axisStart=NaN;axisMarker=-1;
    overlayControls=video.controls;video.controls=false;
    $('overlay-axis').hidden=false;$('overlay-now-line').hidden=false;
    $('browser').className='channel-mode player-overlay';$('browser').hidden=false;
    $('overlay-close').hidden=false;$('browse-hint').hidden=true;$('overlay-hint').hidden=false;
    list.setAttribute('role','listbox');list.setAttribute('tabindex','-1');
    paintList('channels',Math.min(selected,Math.max(0,channelEntries().length-1)),playing.id);
    list.focus();keepBackInApp();
  }
  function cancelOverlayTune(){
    if(!overlayTuning)return;
    playSerial++;overlayTuning=false;status('');
  }
  function closeOverlay(){
    if(!overlayOpen)return;
    cancelOverlayTune();stopHold();overlayOpen=false;video.controls=overlayControls;
    $('browser').hidden=true;$('browser').className='channel-mode';
    $('overlay-close').hidden=true;$('overlay-empty').hidden=true;
    $('overlay-axis').hidden=true;$('overlay-now-line').hidden=true;
    $('overlay-hint').hidden=true;$('browse-hint').hidden=false;
    list.removeAttribute('role');list.removeAttribute('tabindex');list.removeAttribute('aria-activedescendant');
    if(document.activeElement===list||document.activeElement===$('overlay-close'))document.activeElement.blur();
    slots.forEach(function(slot){
      slot.el.removeAttribute('role');slot.el.removeAttribute('aria-selected');slot.el.removeAttribute('aria-current');
      slot.identity.hidden=true;slot.timeline.hidden=true;slot.overlayName.textContent='';slot.overlayNumber.textContent='';
      slot.timelineKey='';slot.cells.forEach(function(cell){cell.el.hidden=true;cell.title.textContent='';cell.el.removeAttribute('title');});
    });
    status('');
  }
  function tuneOverlay(){
    if(!overlayOpen||mode!=='player'||overlayTuning||!entries[selected]||!playing||!stream||stream.failed)return;
    var item=entries[selected];
    if(item.id===playing.id){closeOverlay();return;}
    // The existing source and watchdog stay active while the tune is pending.
    // Back or a playback failure invalidates the response without stopping it.
    var serial=++playSerial, attempt=stream;
    overlayTuning=true;stopHold();status('Переключение на '+item.name+'…');
    api('/msx/web-tv/play/'+item.id,{method:'POST'}).then(function(data){
      if(serial!==playSerial||!overlayOpen||mode!=='player'||stream!==attempt||attempt.failed||document.hidden)return;
      overlayTuning=false;closeOverlay();
      recent=[item.id].concat(recent.filter(function(id){return id!==item.id;})).slice(0,5000);
      playing=item;$('player-title').textContent=item.name;repaintGuide();
      // Assigning the new source on the same video element switches streams.
      startPlayback(data.url);
    }).catch(function(e){
      if(serial===playSerial&&overlayOpen){overlayTuning=false;status(e.message);}
    });
  }
  function measure() {
    rowHeight = Math.max(1, list.clientHeight / visible);
    for (var i=0;i<slots.length;i++) slots[i].el.style.height = rowHeight + 'px';
  }
  function buildSlots() {
    for (var i=0;i<visible+4;i++) {
      var el=document.createElement('div'); el.className='channel'; el.id='channel-slot-'+i;
      var number=document.createElement('span'); number.className='number';
      var logo=document.createElement('img'); logo.className='logo'; logo.alt=''; logo.hidden=true;
      var body=document.createElement('div'); body.className='label';
      var title=document.createElement('div'); title.className='name';
      var sub=document.createElement('div'); sub.className='sub';
      var track=document.createElement('div'); track.className='track';
      var progress=document.createElement('div'); progress.className='progress'; track.appendChild(progress);
      body.appendChild(title); body.appendChild(sub); body.appendChild(track);
      el.appendChild(number); el.appendChild(logo); el.appendChild(body);
      var identity=document.createElement('div');identity.className='overlay-channel';identity.hidden=true;
      var overlayNumber=document.createElement('span');overlayNumber.className='overlay-number';
      var overlayName=document.createElement('span');overlayName.className='overlay-channel-name';
      identity.appendChild(overlayNumber);identity.appendChild(overlayName);el.appendChild(identity);
      var timeline=document.createElement('div');timeline.className='timeline';timeline.hidden=true;
      var cells=[];
      for(var j=0;j<6;j++){
        var cell=document.createElement('div');cell.className='programme-cell';cell.hidden=true;
        var cellTitle=document.createElement('span');cell.appendChild(cellTitle);timeline.appendChild(cell);
        cells.push({el:cell,title:cellTitle});
      }
      el.appendChild(timeline);layer.appendChild(el);
      var slot={el:el,number:number,logo:logo,title:title,sub:sub,track:track,progress:progress,index:-1,key:'',
        identity:identity,overlayNumber:overlayNumber,overlayName:overlayName,timeline:timeline,cells:cells,timelineKey:''};
      logo.addEventListener('error',function(){this.hidden=true;});
      el.addEventListener('click',function(){var index=Number(this.dataset.index); if(overlayTuning||!Number.isInteger(index)||!entries[index])return; scroll.jump(index); selected=index; if(overlayOpen)tuneOverlay();else activate();});
      slots.push(slot);
    }
  }
  function formatAxisTime(ms){
    var date=new Date(ms);
    if(axisFormat)return axisFormat.format(date);
    return ('0'+date.getHours()).slice(-2)+':'+('0'+date.getMinutes()).slice(-2);
  }
  function paintOverlayAxis(now){
    var start=Math.floor(now/overlayTick)*overlayTick;
    if(start!==axisStart){
      axisStart=start;
      var ticks=$('overlay-axis-ticks'),old=ticks.querySelectorAll('.axis-tick');
      for(var i=0;i<old.length;i++)ticks.removeChild(old[i]);
      for(var j=0;j<=6;j++){
        var tick=document.createElement('span');tick.className='axis-tick'+(j===0?' first':j===6?' last':'');
        tick.style.left=(j/6*100)+'%';tick.textContent=formatAxisTime(start+j*overlayTick);ticks.appendChild(tick);
      }
    }
    var marker=(now-axisStart)/overlayHorizon;
    if(marker!==axisMarker){
      axisMarker=marker;
      $('overlay-axis-now').style.left=(100*marker)+'%';
      $('overlay-now-line').style.left=(24+76*marker)+'%';
    }
  }
  function paintTimeline(slot,item,now){
    var end=axisStart+overlayHorizon;
    var schedule=(item.programme?[item.programme]:[]).concat(item.next||[]).filter(function(p){
      return typeof p.start==='number'&&typeof p.stop==='number'&&isFinite(p.start)&&isFinite(p.stop)
        &&p.stop>now&&p.stop>p.start&&p.start<end;
    }).sort(function(a,b){return a.start-b.start;});
    var blocks=[],previousEnd=axisStart;
    schedule.forEach(function(p){
      var left=Math.max(axisStart,p.start,previousEnd),right=Math.min(end,p.stop);
      if(right<=left||blocks.length>=slot.cells.length)return;
      blocks.push({title:p.title||'Без названия',left:(left-axisStart)/overlayHorizon*100,
        width:(right-left)/overlayHorizon*100,current:p.start<=now&&now<p.stop,untimed:false});
      previousEnd=right;
    });
    if(!blocks.length){
      var p=guideAt(item,now).programme;
      blocks.push({title:p?p.title:'Нет данных EPG',left:0,width:100,current:false,untimed:true});
    }
    var key=JSON.stringify(blocks);
    if(key===slot.timelineKey)return;
    slot.timelineKey=key;
    slot.cells.forEach(function(cell,i){
      var block=blocks[i];cell.el.hidden=!block;
      if(!block){cell.title.textContent='';cell.el.removeAttribute('title');return;}
      cell.el.className='programme-cell'+(block.current?' current':'')+(block.untimed?' untimed':'');
      cell.el.style.left=block.left+'%';cell.el.style.width=block.width+'%';
      cell.title.textContent=block.title;cell.el.title=block.title;
    });
  }
  function setGuide(item) {
    var view=listMode();
    if(overlayOpen){lastGuide=view+'|'+(item&&(item.id||item.name));return;}
    if (!item) {lastGuide=view+'|undefined';guide.textContent=searchResults?'Ничего не найдено':'Нет каналов. Добавляйте любимые каналы из меню просмотра.';return;}
    var key=view+'|'+(item.id||item.name);
    var live=view==='groups'?null:guideAt(item,guideNow());
    var signature=live?JSON.stringify([live.programme&&[live.programme.title,live.programme.time,live.programme.description,Math.floor(live.programme.progress*100)],live.next.map(function(p){return [p.title,p.time];})]):'';
    if (key===lastGuide&&signature===lastGuideSignature) return;
    lastGuide=key;lastGuideSignature=signature; guide.textContent='';
    function add(tag,cls,value) {var el=document.createElement(tag);el.className=cls;el.textContent=value;guide.appendChild(el);}
    add('h2','guide-title',item.name);
    if(view==='groups'){
      add('p','muted',item.channels.length+' каналов');
      if(item.id==='favorites')add('p','guide-hint','Добавляйте каналы во время просмотра: ↓, затем OK.');
      if(item.art){var art=document.createElement('img');art.className='genre-art';art.src=item.art;art.alt='';guide.appendChild(art);}
      add('p','guide-hint','OK · Открыть категорию');return;
    }
    var programme=live.programme;
    if(programme){
      add('div','accent','В ЭФИРЕ  '+programme.time);
      add('h3','programme-title',programme.title);
      var track=document.createElement('div');track.className='guide-track';var fill=document.createElement('div');fill.style.width=(Math.max(0,Math.min(1,programme.progress||0))*100)+'%';track.appendChild(fill);guide.appendChild(track);
      if(programme.description)add('p','description',programme.description);
    } else add('p','muted','Телепрограмма недоступна');
    if(live.next.length)add('div','section-label','ДАЛЕЕ');
    live.next.forEach(function(p){var row=document.createElement('div');row.className='upcoming';var time=document.createElement('span');time.className='upcoming-time';time.textContent=p.time;var title=document.createElement('span');title.textContent=p.title;row.appendChild(time);row.appendChild(title);guide.appendChild(row);});
  }
  function render(state) {
    selected=state.selected; lastOffset=state.offset;
    var view=listMode(), now=guideNow();
    if(overlayOpen)paintOverlayAxis(now);
    var first=Math.max(0,Math.floor(state.offset)-1);
    var end=Math.min(entries.length,first+slots.length);
    $('counter').textContent=entries.length?(selected+1)+' / '+entries.length:'0 / 0';
    for(var i=0;i<slots.length;i++){
      var slot=slots[i], index=first+((i-first%slots.length+slots.length)%slots.length), item=index<end?entries[index]:null;
      slot.el.hidden=!item; if(!item)continue;
      slot.identity.hidden=!overlayOpen;slot.timeline.hidden=!overlayOpen;
      slot.el.style.transform='translate3d(0,'+((index-state.offset)*rowHeight)+'px,0)';
      var current=overlayOpen&&playing&&item.id===playing.id;
      slot.el.className='channel'+(index===selected?' active':'')+(current?' playing':'');
      if(overlayOpen){
        slot.el.setAttribute('role','option');slot.el.setAttribute('aria-selected',String(index===selected));
        if(current)slot.el.setAttribute('aria-current','true');else slot.el.removeAttribute('aria-current');
        if(index===selected)list.setAttribute('aria-activedescendant',slot.el.id);
      }
      slot.el.dataset.index=index;
      var key=view+'|'+(item.id||item.name)+'|'+(item.favorite?'1':'0')+'|'+(view==='groups'?item.channels.length:'');
      if(slot.key!==key){
        slot.key=key;
        slot.number.textContent=view==='channels'?String(item.number||index+1):String(index+1);
        slot.title.textContent=(item.favorite?'★ ':'')+item.name;
        if(view==='groups')slot.sub.textContent=item.channels.length+' каналов';
        var artwork=view==='groups'?item.art:item.logo;
        if(artwork){slot.logo.hidden=false;slot.logo.src=artwork;}else{slot.logo.hidden=true;slot.logo.removeAttribute('src');}
      }
      if(overlayOpen){
        if(slot.overlayNumber.textContent!==slot.number.textContent)slot.overlayNumber.textContent=slot.number.textContent;
        if(slot.overlayName.textContent!==slot.title.textContent)slot.overlayName.textContent=slot.title.textContent;
        paintTimeline(slot,item,now);
      }
      var p=view==='channels'?guideAt(item,now).programme:null;
      if(view==='channels'){
        var label=p?p.title:'Нет данных EPG';
        if(slot.sub.textContent!==label)slot.sub.textContent=label;
      }
      var hidden=!p, width=(p?Math.floor(p.progress*100):0)+'%';
      if(slot.track.hidden!==hidden)slot.track.hidden=hidden;
      if(slot.progress.style.width!==width)slot.progress.style.width=width;
    }
    if(overlayOpen&&!entries.length)list.removeAttribute('aria-activedescendant');
    // Expensive description updates wait until hold ends; selection itself moves every frame.
    if (!held || !lastGuide) setGuide(entries[selected]);
  }
  function loop(now) {
    if (mode==='groups'||mode==='channels'||overlayOpen){
      if(held && now-lastKey>750) stopHold();
      if(scroll){var state=scroll.frame(now);if(state.moving||lastOffset!==state.offset||selected!==state.selected||!lastGuide||lastGuide!==listMode()+'|'+((entries[state.selected]||{}).id||(entries[state.selected]||{}).name))render(state);}
    }
    raf=requestAnimationFrame(loop);
  }
  function load(afterLogin) {
    showMode('loading');status('');
    var startedAt=Date.now();
    api('/msx/web-tv/catalog').then(function(data){groups=data.groups;syncGuideClock(data.guideUpdatedAt,startedAt);nextGuideRefresh=startedAt+300000;recent=Array.isArray(data.recent)?data.recent.slice():[];searchResults=false;searchOrigin=null;showList('groups',0);status('');}).catch(function(e){
      if(e.status===401){showMode('login');status(afterLogin===true?'Не удалось сохранить сессию. Проверьте настройки cookies в MSX.':'');}
      else {showMode('load-error');status(e.message);}
    });
  }
  $('loading-retry').addEventListener('click',load);
  function loginKeys(){return $('login-keys').querySelectorAll('button');}
  function focusLogin(index){
    loginIndex=Math.max(0,Math.min(11,index));
    var keys=loginKeys();
    for(var i=0;i<keys.length;i++)keys[i].classList.toggle('key-active',i===loginIndex);
    keys[loginIndex].focus();
  }
  function loginInput(value){
    if(loginBusy)return;
    var field=$('code');
    if(value==='delete')field.value=field.value.slice(0,-1);
    else if(value==='submit'){submitLogin();return;}
    else if(field.value.length<12)field.value+=value;
    if(value!=='delete'&&field.value.length===12)focusLogin(11);
  }
  function submitLogin(){
    if(loginBusy||mode!=='login')return;
    if(!/^[0-9]{12}$/.test($('code').value)){status('Введите все 12 цифр кода');return;}
    loginBusy=true;status('Вход…');
    api('/msx/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:$('code').value})}).then(function(data){
      if(data.response.status!==200)throw new Error(data.response.message||'Ошибка входа');
      loginBusy=false;$('code').value='';load(true);
    }).catch(function(e){loginBusy=false;status(e.message);focusLogin(11);});
  }
  Array.prototype.forEach.call(loginKeys(),function(button,i){
    button.addEventListener('click',function(){focusLogin(i);loginInput(button.getAttribute('data-login-key'));});
  });
  $('login-form').addEventListener('submit',function(e){e.preventDefault();submitLogin();});
  function headerButtons(){
    if(mode==='channels')return ['sort-recent','sort-alpha','sort-number','search-open'].map($);
    return [$('search-open')];
  }
  function leaveHeader(){headerIndex=-1;$('browser').classList.remove('header-focused');if(document.activeElement&&['sort-recent','sort-alpha','sort-number','search-open'].indexOf(document.activeElement.id)!==-1)document.activeElement.blur();}
  function paintSort(){['recent','alpha','number'].forEach(function(value){$('sort-'+value).setAttribute('aria-pressed',String(sortMode===value));});}
  function chooseSort(value){
    if(mode!=='channels')return;
    sortMode=value;showList('channels',0);
    focusHeader(['recent','alpha','number'].indexOf(value));
  }
  function focusHeader(index){stopHold();var buttons=headerButtons();headerIndex=Math.max(0,Math.min(buttons.length-1,index));keepBackInApp();$('browser').classList.add('header-focused');buttons[headerIndex].focus();}
  function searchLayout(){
    var rows={ru:['ЙЦУКЕНГШЩЗХЪ','ФЫВАПРОЛДЖЭ','ЯЧСМИТЬБЮЁ'],en:['QWERTYUIOP','ASDFGHJKL','ZXCVBNM'],num:['12345','67890','-+._']};
    keyboardRows=rows[language].map(function(row){return row.split('').map(function(k){return {label:k,value:k};});});
    keyboardRows.push([{label:language==='ru'?'EN':language==='en'?'123':'RU',value:'language'},{label:'Пробел',value:'space'},{label:'⌫',value:'delete'},{label:'Сброс',value:'clear'},{label:'Найти',value:'results'}]);
  }
  function paintSearchFocus(){
    var keys=$('search-keys').querySelectorAll('button'), results=$('search-preview').querySelectorAll('button');
    for(var i=0;i<keys.length;i++)keys[i].classList.toggle('key-active',resultFocus<0&&Number(keys[i].dataset.row)===keyRow&&Number(keys[i].dataset.col)===keyCol);
    for(var j=0;j<results.length;j++)results[j].classList.toggle('key-active',resultFocus===j);
  }
  function showSearchResults(index){
    if(!matches.length)return;
    searchResults=true;showList('channels',index||0);
  }
  function paintSearch(){
    $('search-query').textContent=query||'Введите название канала';
    matches=sortWebChannels(searchWebChannels(groups,query),sortMode,recent);
    $('search-count').textContent=matches.length+' каналов';
    var preview=$('search-preview');preview.textContent='';
    function result(label,index){
      var button=document.createElement('button');button.type='button';button.textContent=label;
      button.addEventListener('click',function(){showSearchResults(index);});preview.appendChild(button);
    }
    if(matches.length){
      matches.slice(0,5).forEach(function(c,i){result(c.name,i);});
      result('Все результаты ('+matches.length+')',0);
    }else{var hint=document.createElement('p');hint.textContent=query.trim()?'Ничего не найдено':'Введите часть названия. Результаты появятся здесь.';preview.appendChild(hint);}
    if(resultFocus>=preview.querySelectorAll('button').length)resultFocus=-1;
    paintSearchFocus();
  }
  function buildKeyboard(){
    searchLayout();var keyboard=$('search-keys');keyboard.textContent='';keyboard.className='keyboard-'+language;
    keyboardRows.forEach(function(row,r){
      var line=document.createElement('div');line.className='keyboard-row'+(r===keyboardRows.length-1?' keyboard-actions':'');
      row.forEach(function(k,c){
        var button=document.createElement('button');button.type='button';button.textContent=k.label;button.dataset.row=r;button.dataset.col=c;button.setAttribute('data-key',k.value);
        button.addEventListener('click',function(){keyRow=r;keyCol=c;resultFocus=-1;applyKey(k.value);});
        line.appendChild(button);
      });keyboard.appendChild(line);
    });
    keyRow=Math.min(keyRow,keyboardRows.length-1);keyCol=Math.min(keyCol,keyboardRows[keyRow].length-1);paintSearch();
  }
  function applyKey(value){
    if(value==='language'){language=language==='ru'?'en':language==='en'?'num':'ru';keyRow=0;keyCol=0;buildKeyboard();return;}
    if(value==='results'){showSearchResults(0);return;}
    if(value==='clear')query='';
    else if(value==='delete')query=query.slice(0,-1);
    else if(query.length<60)query+=value==='space'?' ':value;
    paintSearch();
  }
  function openSearch(){
    if(mode!=='groups'&&mode!=='channels')return;
    if(!searchResults)searchOrigin={mode:mode,index:selected};
    searchResults=false;resultFocus=-1;showMode('search');buildKeyboard();
  }
  function closeSearch(){
    var origin=searchOrigin||{mode:'groups',index:0};
    searchResults=false;searchOrigin=null;showList(origin.mode,origin.index);
  }
  function searchKey(key,code){
    var up=key==='ArrowUp'||code===38, down=key==='ArrowDown'||code===40, left=key==='ArrowLeft'||code===37, right=key==='ArrowRight'||code===39;
    var count=$('search-preview').querySelectorAll('button').length;
    if(key==='Enter'||code===13){
      if(resultFocus>=0)showSearchResults(resultFocus<Math.min(5,matches.length)?resultFocus:0);
      else applyKey(keyboardRows[keyRow][keyCol].value);
    }else if(resultFocus>=0){
      if(left)resultFocus=-1;else if(up)resultFocus=Math.max(0,resultFocus-1);else if(down)resultFocus=Math.min(count-1,resultFocus+1);
    }else if(right){if(keyCol<keyboardRows[keyRow].length-1)keyCol++;else if(count)resultFocus=0;}
    else if(left)keyCol=Math.max(0,keyCol-1);
    else if(up||down){var nextRow=Math.max(0,Math.min(keyboardRows.length-1,keyRow+(up?-1:1)));keyCol=keyboardColumn(keyboardRows,keyRow,keyCol,nextRow);keyRow=nextRow;}
    paintSearchFocus();
  }
  function updateFavorite(id,value) {
    var favoriteGroup=null, current=null;
    groups.forEach(function(group){
      if(group.id==='favorites'){favoriteGroup=group;return;}
      group.channels.forEach(function(c){if(c.id===id){c.favorite=value;current=c;}});
    });
    if(playing&&playing.id===id)playing.favorite=value;
    if(favoriteGroup){
      var old=favoriteGroup.channels.filter(function(c){return c.id===id;})[0];
      if(value && !old && current)favoriteGroup.channels.unshift(current);
      if(!value)favoriteGroup.channels=favoriteGroup.channels.filter(function(c){return c.id!==id;});
      if(old)old.favorite=value;
      if(favoriteGroup.channels.length>100)favoriteGroup.channels=favoriteGroup.channels.slice(0,100);
    }
  }
  function paintInfo() {
    if(!playing)return;
    var p=guideAt(playing,guideNow()).programme;
    $('info-channel').textContent=playing.name;
    $('info-time').textContent=p?'В ЭФИРЕ · '+p.time:'ПРЯМОЙ ЭФИР';
    $('info-programme').textContent=p?p.title:'Телепрограмма недоступна';
    $('info-description').textContent=p&&p.description?p.description:'Описание отсутствует в телепрограмме';
    $('info-favorite').textContent=playing.favorite?'★ Убрать из избранного':'☆ Добавить в избранное';
    $('info-favorite').setAttribute('aria-pressed',String(Boolean(playing.favorite)));
    $('info-favorite').disabled=favoritePending;
  }
  function closeInfo() {
    infoOpen=false;infoSerial++;$('player-info').hidden=true;
    if(document.activeElement===$('info-favorite'))$('info-favorite').blur();
  }
  function openInfo() {
    if(!playing||infoOpen||overlayOpen||stream&&stream.failed)return;
    infoOpen=true;clearTimeout(barTimer);$('playerbar').hidden=true;
    $('player-info').hidden=false;paintInfo();$('info-favorite').focus();
    var serial=++infoSerial, id=playing.id;
    api('/msx/web-tv/info/'+id).then(function(data){
      if(mode!=='player'||!infoOpen||serial!==infoSerial||!playing||playing.id!==id)return;
      applyGuide(playing,data);
      if(!favoritePending)updateFavorite(id,data.favorite);
      paintInfo();
    }).catch(function(){/* Keep the catalog snapshot available on a temporary refresh failure. */});
  }
  function changeFavorite() {
    if(mode!=='player'||!infoOpen||!playing||favoritePending)return;
    var id=playing.id, attempt=stream, serial=++infoSerial;
    favoritePending=true;paintInfo();status('');
    api('/msx/web-tv/favorite/'+id,{method:'POST'}).then(function(data){
      updateFavorite(id,data.favorite);
    }).catch(function(e){
      if(infoOpen&&stream===attempt&&infoSerial===serial)status(e.message);
    }).then(function(){
      favoritePending=false;if(infoOpen){paintInfo();$('info-favorite').focus();}
      if(overlayOpen&&!overlayTuning){
        var overlayId=entries[selected]&&entries[selected].id;
        paintList('channels',Math.min(selected,Math.max(0,channelEntries().length-1)),overlayId);
      }
      if(mode==='channels'||mode==='groups'){
        var selectedId=entries[selected]&&entries[selected].id;
        if(mode==='channels'&&!searchResults&&groups[groupIndex]&&groups[groupIndex].id==='favorites'){
          showList('channels',Math.min(selected,Math.max(0,groups[groupIndex].channels.length-1)),selectedId);
        }else if(scroll){lastGuide='';render(scroll.frame(performance.now()));}
      }
    });
  }
  function releaseVideo() {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  function clearRetryCountdown(attempt) {
    if(attempt){clearTimeout(attempt.retryTimer);attempt.retryTimer=0;}
  }
  function scheduleRetry(attempt) {
    var deadline=performance.now()+3000;
    function tick(){
      if(stream!==attempt||!attempt.failed||mode!=='player'||document.hidden||blurredPlayer)return;
      var remaining=deadline-performance.now();
      if(remaining<=0){startPlayback(attempt.url,attempt.autoRetries+1);return;}
      var seconds=Math.ceil(remaining/1000);
      $('play-retry').textContent='Повторить ('+seconds+')';
      attempt.retryTimer=setTimeout(tick,remaining-(seconds-1)*1000);
    }
    tick();
  }
  function failPlayback(attempt,message,manualOnly) {
    if(!attempt||stream!==attempt||attempt.failed)return;
    clearTimeout(attempt.timer);
    attempt.failed=true;
    releaseVideo();
    closeOverlay();closeInfo();
    var retry=$('play-retry');
    retry.textContent='Повторить';
    retry.hidden=false;
    // Retry a recoverable failure automatically, but avoid endless immediate reconnects.
    attempt.autoRetryEligible=!manualOnly&&attempt.autoRetries<3;
    var canRetry=attempt.autoRetryEligible&&!document.hidden&&!blurredPlayer;
    status(canRetry?message.replace(' Нажмите «Повторить».',''):message);
    showPlayerBar();
    retry.focus();
    if(canRetry)scheduleRetry(attempt);
  }
  function watchPlayback() {
    var attempt=stream;
    if(!attempt||attempt.failed)return;
    clearTimeout(attempt.timer);
    if(document.hidden||attempt.advanced&&video.paused)return;
    attempt.timer=setTimeout(function(){
      failPlayback(attempt,'Поток не отвечает. Нажмите «Повторить».');
    },attempt.advanced?12000:startupTimeoutMs);
  }
  function startPlayback(url,autoRetries) {
    if(stream){clearTimeout(stream.timer);clearRetryCountdown(stream);}
    var attempt={url:url,time:0,playing:false,advanced:false,failed:false,timer:0,retryTimer:0,autoRetries:autoRetries||0,lastProgressAt:Date.now()};
    stream=attempt;blurredPlayer=null;
    $('play-retry').hidden=true;$('play-retry').textContent='Повторить';
    status('Подключение к эфиру…');
    showPlayerBar();
    function playFailed(error) {
      var needsGesture=error&&error.name==='NotAllowedError';
      failPlayback(attempt,needsGesture
        ? 'Для запуска нажмите «Повторить».': 'Не удалось воспроизвести эфир. Нажмите «Повторить».',needsGesture);
    }
    try {
      video.src=url;
      watchPlayback();
      var result=video.play();
      if(result&&result.catch)result.catch(playFailed);
    } catch(error){playFailed(error);}
  }
  function retryPlayback() {
    // Keep play() in the OK or pointer event to preserve user activation.
    if(stream&&stream.failed&&!document.hidden)startPlayback(stream.url);
  }
  function stopPlayback() {
    if(stream){clearTimeout(stream.timer);clearRetryCountdown(stream);}
    stream=null;
    releaseVideo();
  }
  function activate() {
    if(mode==='groups'&&entries[selected]){searchResults=false;groupIndex=selected;showList('channels',0);return;}
    if(mode!=='channels'||!entries[selected])return;
    var item=entries[selected], serial=++playSerial;
    stopHold();status('Запуск '+item.name+'…');
    api('/msx/web-tv/play/'+item.id,{method:'POST'}).then(function(data){
      if(serial!==playSerial||mode!=='channels'||document.hidden)return;
      recent=[item.id].concat(recent.filter(function(id){return id!==item.id;})).slice(0,5000);
      playing=item;showMode('player');$('player-title').textContent=item.name;repaintGuide();
      startPlayback(data.url);
    }).catch(function(e){if(serial===playSerial)status(e.message);});
  }
  function returnToMsx(){
    if(launchedFromMsx&&canExit){
      stopHold();
      history.go(history.state&&history.state.heysmartTv==='view'?-2:-1);
    }
    else status('Используйте кнопку Назад браузера для выхода.');
  }
  function returnToChannels(){
    if(mode!=='player')return;
    playSerial++;closeOverlay();stopHold();closeInfo();status('');
    hiddenPlayer=false;blurredPlayer=null;
    var id=playing&&playing.id;
    stopPlayback();var next=channelEntries();playing=null;
    showList('channels',Math.min(selected,Math.max(0,next.length-1)),id);
    guideTick();
  }
  function back(){
    playSerial++; stopHold();
    if(infoOpen){closeInfo();return;}
    if(overlayOpen){closeOverlay();return;}
    if(headerIndex>=0){leaveHeader();return;}
    status('');
    if(mode==='player')returnToChannels();
    else if(mode==='channels'&&searchResults){searchResults=false;showMode('search');buildKeyboard();}
    else if(mode==='search')closeSearch();
    else if(mode==='channels')showList('groups',groupIndex);
    else if(launchedFromMsx) returnToMsx();
  }
  window.addEventListener('popstate',function(event){
    if(!event.state||event.state.heysmartTv!=='entry')return;
    if(hasInnerView()){
      back();
      if(hasInnerView())keepBackInApp();
    }else if(canExit)history.back();
  });
  $('back').addEventListener('click',back);
  $('overlay-close').addEventListener('click',closeOverlay);
  $('play-retry').addEventListener('click',retryPlayback);
  $('info-favorite').addEventListener('click',changeFavorite);
  $('search-open').addEventListener('click',openSearch);
  ['recent','alpha','number'].forEach(function(value){$('sort-'+value).addEventListener('click',function(){chooseSort(value);});});
  video.addEventListener('error',function(){if(video.error)failPlayback(stream,'Не удалось загрузить эфир. Нажмите «Повторить».');});
  video.addEventListener('ended',function(){if(video.ended)failPlayback(stream,'Эфир прервался. Нажмите «Повторить».');});
  video.addEventListener('playing',function(){
    if(stream&&!stream.failed&&!stream.playing){
      stream.playing=true;
      stream.time=video.currentTime;
      stream.lastProgressAt=Date.now();
    }
  });
  video.addEventListener('play',function(){if(stream&&stream.advanced)watchPlayback();});
  video.addEventListener('pause',function(){if(video.paused&&stream&&stream.advanced)clearTimeout(stream.timer);});
  video.addEventListener('timeupdate',function(){
    if(!stream||stream.failed||!stream.playing||video.paused||video.currentTime===stream.time)return;
    stream.time=video.currentTime;
    stream.lastProgressAt=Date.now();
    stream.autoRetries=0;
    if(!stream.advanced)status('');
    stream.advanced=true;
    watchPlayback();
  });
  document.addEventListener('keydown',function(e){
    var code=e.keyCode||e.which, key=e.key;
    if(mode==='loading'||mode==='load-error'){
      if(launchedFromMsx&&(key==='Escape'||key==='BrowserBack'||key==='Backspace'||code===10009||code===461)){e.preventDefault();if(!e.repeat)back();}
      else if(key==='Enter'||code===13){e.preventDefault();if(!e.repeat&&mode==='load-error')load();}
      else if(code>=37&&code<=40||/^Arrow/.test(key||''))e.preventDefault();
      return;
    }
    if(mode==='login'){
      if(launchedFromMsx&&(key==='Escape'||key==='BrowserBack'||code===10009||code===461)){e.preventDefault();if(!e.repeat)returnToMsx();return;}
      if(key==='ArrowUp'||code===38||key==='ArrowDown'||code===40||key==='ArrowLeft'||code===37||key==='ArrowRight'||code===39){
        e.preventDefault();if(e.repeat||loginBusy)return;
        var row=Math.floor(loginIndex/3), col=loginIndex%3;
        if(key==='ArrowUp'||code===38)row=Math.max(0,row-1);
        else if(key==='ArrowDown'||code===40)row=Math.min(3,row+1);
        else if(key==='ArrowLeft'||code===37)col=Math.max(0,col-1);
        else col=Math.min(2,col+1);
        focusLogin(row*3+col);return;
      }
      if(key==='Enter'||code===13){e.preventDefault();if(!e.repeat)loginInput(loginKeys()[loginIndex].getAttribute('data-login-key'));return;}
      if(key==='Backspace'||code===8){e.preventDefault();if(!e.repeat)loginInput('delete');return;}
      var digit=key&&/^[0-9]$/.test(key)?key:code>=48&&code<=57?String(code-48):code>=96&&code<=105?String(code-96):null;
      if(digit!==null){e.preventDefault();if(!e.repeat)loginInput(digit);}
      return;
    }
    var isBack=key==='Escape'||key==='Backspace'||key==='BrowserBack'||code===10009||code===461;
    if(mode==='search'){
      if(isBack){e.preventDefault();if(!e.repeat)back();return;}
      if(key==='Enter'||code===13||code>=37&&code<=40||/^Arrow/.test(key||'')){e.preventDefault();if(!e.repeat)searchKey(key,code);return;}
      if(key&&key.length===1&&/^[а-яёa-z0-9 ._+-]$/i.test(key)){e.preventDefault();applyKey(key.toUpperCase());}return;
    }
    if(headerIndex>=0&&(mode==='groups'||mode==='channels')){
      e.preventDefault();if(e.repeat)return;
      if(isBack){back();return;}
      if(key==='ArrowDown'||code===40){leaveHeader();return;}
      if(key==='ArrowLeft'||code===37)focusHeader(headerIndex-1);
      else if(key==='ArrowRight'||code===39)focusHeader(headerIndex+1);
      else if(key==='Enter'||code===13)headerButtons()[headerIndex].click();
      return;
    }
    if(mode==='channels'&&(key==='ArrowLeft'||code===37)){
      e.preventDefault();
      if(!e.repeat){
        // Left goes straight to the category catalog; Back still returns to search.
        if(searchResults){
          if(searchOrigin&&searchOrigin.mode==='groups')groupIndex=searchOrigin.index;
          searchResults=false;searchOrigin=null;
        }
        back();
      }
      return;
    }
    if(overlayOpen){
      if(isBack){e.preventDefault();if(!e.repeat)back();return;}
      if(key==='Enter'||code===13){
        e.preventDefault();
        if(!e.repeat){if(document.activeElement===$('overlay-close'))closeOverlay();else tuneOverlay();}
        return;
      }
      if(key==='ArrowUp'||key==='ArrowDown'||code===38||code===40){
        e.preventDefault();if(overlayTuning)return;
        if(document.activeElement===$('overlay-close'))list.focus();
        var overlayDir=(key==='ArrowUp'||code===38)?-1:1;
        lastKey=performance.now();if(held!==overlayDir){held=overlayDir;scroll.down(overlayDir,lastKey);}
        return;
      }
      if(key==='ArrowLeft'||key==='ArrowRight'||code===37||code===39)e.preventDefault();
      return;
    }
    if(mode==='player'&&stream&&stream.failed&&(key==='ArrowLeft'||key==='ArrowRight'||code===37||code===39)){
      e.preventDefault();
      $(key==='ArrowLeft'||code===37?'play-retry':'back').focus();
    }else if(key==='ArrowUp'||key==='ArrowDown'||code===38||code===40){
      if(mode==='player'){e.preventDefault();if(e.repeat)return;if(key==='ArrowDown'||code===40)openInfo();else if(infoOpen)closeInfo();return;}
      e.preventDefault();var dir=(key==='ArrowUp'||code===38)?-1:1;
      if(dir===-1&&selected===0&&held===0&&!e.repeat){focusHeader(mode==='channels'?['recent','alpha','number'].indexOf(sortMode):0);return;}
      lastKey=performance.now();if(held!==dir){held=dir;scroll.down(dir,lastKey);}
    }else if(key==='Enter'||code===13){
      e.preventDefault();if(e.repeat)return;
      if(mode==='player'&&infoOpen)changeFavorite();
      else if(mode==='player'&&document.activeElement===$('back')&&!$('playerbar').hidden)back();
      else if(mode==='player'&&stream&&stream.failed)retryPlayback();
      else if(mode==='player')openOverlay();
      else activate();
    }else if(isBack&&(hasInnerView()||launchedFromMsx)){
      e.preventDefault();if(!e.repeat)back();
    }
  });
  document.addEventListener('keyup',function(e){var key=e.key,code=e.keyCode||e.which;var dir=(key==='ArrowUp'||code===38)?-1:(key==='ArrowDown'||code===40)?1:0;if(dir===held)stopHold();});
  window.addEventListener('blur',function(){
    stopHold();
    if(mode==='player'){
      cancelOverlayTune();
      blurredPlayer={stream:stream,time:Date.now(),paused:!!(stream&&stream.advanced&&!stream.failed&&video.paused)};
      clearRetryCountdown(stream);
      if(stream&&stream.failed)$('play-retry').textContent='Повторить';
    }
    else if(mode==='channels'){playSerial++;status('');}
  });
  window.addEventListener('focus',function(){
    var suspended=blurredPlayer;blurredPlayer=null;
    // Some TV browsers report only focus after sleep. Do not exit if playback progressed.
    if(mode!=='player'||!suspended||suspended.stream!==stream||!stream)return;
    if(Date.now()-suspended.time>=15000&&!suspended.paused&&(stream.failed||Date.now()-stream.lastProgressAt>=10000)){
      returnToChannels();return;
    }
    if(stream.failed&&stream.autoRetryEligible&&!document.hidden)scheduleRetry(stream);
  });
  window.addEventListener('pagehide',function(){clearRetryCountdown(stream);});
  window.addEventListener('pageshow',function(event){
    if(event.persisted&&mode==='player')returnToChannels();
    guideTick();
  });
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){
      stopHold();hiddenPlayer=mode==='player';cancelOverlayTune();clearRetryCountdown(stream);
      if(mode==='channels'){playSerial++;status('');}
    }
    else{
      if(hiddenPlayer&&mode==='player')returnToChannels();
      hiddenPlayer=false;guideTick();
    }
    watchPlayback();
  });
  window.addEventListener('resize',function(){measure();if(scroll&&(mode==='groups'||mode==='channels'||overlayOpen))render(scroll.frame(performance.now()));});
  buildSlots();load();setInterval(guideTick,5000);raf=requestAnimationFrame(loop);
}

export function webTvClientScript(startupTimeoutSeconds=60) {
  const seconds=Number(startupTimeoutSeconds);
  // Browsers store setTimeout delays as signed 32-bit milliseconds.
  if(!Number.isInteger(seconds)||seconds<1||seconds>2147483)
    throw new Error('TV_PLAYBACK_STARTUP_TIMEOUT_SECONDS must be an integer between 1 and 2147483');

  return '('+client.toString()+')('+createScroll.toString()+','+searchWebChannels.toString()+','+keyboardColumn.toString()+','+sortWebChannels.toString()+','+(seconds*1000)+');';
}
export const webTvHtml = '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HeySmart TV</title><link rel="stylesheet" href="/msx/web-tv/style.css?v=0906"></head><body><header><strong>HeySmart TV</strong><span class="brand-caption">MIDNIGHT · LIVE TV</span><div id="sort-controls" role="group" aria-label="Сортировка каналов" hidden><button id="sort-recent" class="sort-button" type="button" aria-pressed="true" aria-label="По умолчанию: недавно просмотренные"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>Недавние</button><button id="sort-alpha" class="sort-button" type="button" aria-pressed="false" aria-label="По алфавиту">А–Я</button><button id="sort-number" class="sort-button" type="button" aria-pressed="false" aria-label="По номеру">№</button></div><button id="search-open" hidden type="button" aria-label="Поиск каналов"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2" /><path d="M15.5 15.5L21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Поиск</span></button></header><main id="loading" role="status"><div><p id="loading-message">Загрузка телевидения…</p><button id="loading-retry" hidden>Повторить / OK</button></div></main><main id="login" hidden><form id="login-form"><h1>Войти в профиль</h1><input id="code" type="password" readonly tabindex="-1" aria-label="12-значный код" placeholder="12-значный код"><div id="login-keys" aria-label="Цифровая клавиатура"><button type="button" data-login-key="1">1</button><button type="button" data-login-key="2">2</button><button type="button" data-login-key="3">3</button><button type="button" data-login-key="4">4</button><button type="button" data-login-key="5">5</button><button type="button" data-login-key="6">6</button><button type="button" data-login-key="7">7</button><button type="button" data-login-key="8">8</button><button type="button" data-login-key="9">9</button><button type="button" data-login-key="delete" aria-label="Удалить цифру">⌫</button><button type="button" data-login-key="0">0</button><button type="button" data-login-key="submit" id="login-submit">Войти</button></div><p class="login-hint">Стрелки · OK · Цифры на пульте</p></form></main><main id="browser" hidden><div class="heading"><h1 id="heading"></h1><span id="counter"></span><button id="overlay-close" hidden type="button" aria-label="Закрыть список">×</button></div><div id="overlay-axis" hidden><span class="overlay-axis-left">Канал</span><div id="overlay-axis-ticks"><span id="overlay-axis-now" aria-hidden="true"><span class="now-label">Сейчас</span></span></div></div><div class="columns"><div id="overlay-now-line" hidden aria-hidden="true"></div><section id="list" aria-label="Каналы"><div id="rows"></div><p id="overlay-empty" hidden>Нет каналов в этой категории.</p></section><aside id="guide"></aside></div><footer id="browse-hint">↑ ↓ Удерживайте для ускорения · ↑ с первой строки: меню · ← Категории · OK Выбрать · Back Назад</footer><footer id="overlay-hint" hidden>↑ ↓ Каналы · OK Переключить · Back Закрыть</footer></main><main id="search-screen" hidden><div class="heading"><h1>Поиск каналов</h1><span id="search-count"></span></div><div id="search-query"></div><div class="search-columns"><section id="search-keys" aria-label="Клавиатура"></section><aside id="search-preview" aria-label="Результаты поиска"></aside></div><footer>Стрелки · OK Выбрать · → Результаты · Back Назад</footer></main><main id="player" hidden><video id="video" playsinline controls></video><div class="playerbar" id="playerbar" hidden><div class="player-details"><div class="accent">ПРЯМОЙ ЭФИР</div><strong id="player-title"></strong><div id="player-programme"></div></div><div class="player-actions"><button id="play-retry" type="button" hidden>Повторить</button><button id="back" type="button">Каналы</button></div></div><section id="player-info" hidden aria-label="Информация о канале"><div id="info-time" class="accent"></div><h2 id="info-channel"></h2><h3 id="info-programme"></h3><p id="info-description"></p><button id="info-favorite" aria-pressed="false">☆ Добавить в избранное</button><div class="info-hint">OK · Избранное &nbsp; ↑ / Back · Закрыть</div></section></main><div id="status" role="status"></div><script src="/msx/web-tv/client.js?v=0910"></script></body></html>';
export const webTvCss = `
html,body{margin:0;height:100%;overflow:hidden;background:${theme.background} url('/msx/art/midnight.png?v=1') center center/100% 100% no-repeat;color:#F1F5FA;font:20px Arial,sans-serif;font-size:1.8vw}
*{box-sizing:border-box}[hidden]{display:none!important}
header{height:9vh;padding:0 4vw;display:flex;align-items:center;border-bottom:1px solid ${theme.track};background:rgba(9,13,21,.5)}
header strong{font-size:1.25em;letter-spacing:-.025em}
header .brand-caption{color:${theme.muted};flex:1;margin-left:2vw;font-size:.68em;letter-spacing:.12em}
header button{margin-left:1vw}
#sort-controls{display:inline-flex;align-items:center;padding:.3vh .25vw;border:1px solid ${theme.track};border-radius:28px;background:rgba(9,13,21,.35);white-space:nowrap}
#sort-controls .sort-button{display:inline-flex;align-items:center;justify-content:center;min-height:5vh;margin:0 .15vw;padding:.45em .7em;border:1px solid transparent;border-radius:22px;background:transparent;color:${theme.muted};font-size:.72em;font-weight:600}
#sort-controls .sort-button svg{width:1.2em;height:1.2em;margin-right:.35em;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#sort-controls .sort-button[aria-pressed="true"]{background:${theme.accentSurface};color:${theme.accent};border-color:${theme.track}}
#sort-controls .sort-button:focus{outline:2px solid ${theme.accent};color:#fff}
#search-open{display:inline-flex;align-items:center;justify-content:center;min-height:5.8vh;padding:.5em 1.1em;border-radius:28px;background:rgba(22,69,63,.55);border:1px solid ${theme.track};color:#F1F5FA;font-weight:600;white-space:nowrap}
#search-open svg{width:1.2em;height:1.2em;margin-right:.55em;color:${theme.accent};flex-shrink:0}
#search-open:focus{background:${theme.accentSurface};border-color:${theme.accent};outline:2px solid ${theme.accent}}
button,input{font:inherit;font-size:.8em;padding:.55em .9em;border:1px solid ${theme.track};border-radius:10px;background:${theme.utility};color:white}
button:focus,input:focus{outline:2px solid ${theme.accent}}
#loading{display:flex;height:80vh;align-items:center;justify-content:center;text-align:center;color:${theme.muted}}
#loading-message{font-size:1.1em}
#login{display:flex;height:80vh;align-items:center;justify-content:center}
#login form{display:block;width:30vw;min-width:280px;text-align:center}
#login h1{font-size:1.4em;margin:0 0 2vh;white-space:nowrap}
#login form input{display:block;width:100%;height:7vh;text-align:center;margin:0 0 1.5vh;letter-spacing:.12em}
#login-keys{font-size:0;text-align:center}
#login-keys button{display:inline-block;width:31.3%;margin:.5vh 1%;height:8vh;font-size:1.6vw;vertical-align:middle;padding:0}
#login-keys button.key-active{outline:2px solid ${theme.accent};background:${theme.accentSurface};color:#fff}
#login-submit{color:${theme.accent}}
.login-hint{color:${theme.muted};font-size:.65em;margin-top:2vh}
#browser{padding:2vh 4vw}
.heading{display:flex;align-items:center;justify-content:space-between;height:7vh}
.heading h1{font-size:1.35em;margin:0;letter-spacing:-.025em;text-transform:capitalize}
.heading span{color:${theme.muted};font-size:.85em}
.columns{display:block;position:relative;width:100%;height:72vh}
#list{position:absolute;left:0;top:0;width:46%;height:100%;overflow:hidden}
#rows{position:absolute;top:0;left:0;right:0;bottom:0;width:100%;height:100%}
.channel{position:absolute;left:0;top:0;width:100%;display:flex;align-items:center;padding:.55vh .7vw;background:${theme.surface};border:2px solid ${theme.background};border-radius:12px;will-change:transform;overflow:hidden}
.channel.active{background:${theme.accentSurface};border-color:${theme.accent};box-shadow:inset 0 0 0 1px ${theme.accent}}
.number{width:2.2em;flex-shrink:0;margin-right:.5vw;color:${theme.muted};font-size:.78em;text-align:center}
.logo{width:3.2em;height:2em;flex-shrink:0;margin-right:.7vw;object-fit:contain}
.category-mode .logo{width:3em;height:1.7em;border-radius:6px;object-fit:cover}
.category-mode .name{text-transform:capitalize}
.label{flex:1;min-width:0}
.name,.sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.name{font-weight:bold;font-size:.92em}
.sub{font-size:.7em;color:${theme.muted};margin-top:.15em}
.track,.guide-track{height:3px;background:${theme.track};margin-top:.25em;border-radius:2px;overflow:hidden}
.progress,.guide-track div{height:100%;background:${theme.accent}}
#guide{position:absolute;left:48%;top:0;width:52%;height:100%;overflow:hidden;background:${theme.panel};padding:1.5vw;border:1px solid ${theme.track};border-radius:14px}
.guide-title{margin:0 0 .4em;font-size:1.4em;text-transform:capitalize;letter-spacing:-.025em}
.accent{color:${theme.accent};font-size:.72em;letter-spacing:.04em}
.programme-title{margin:.45em 0;font-size:1.15em}
.description{font-size:.78em;line-height:1.35;color:#D6E0EE;max-height:6.75em;overflow:hidden;margin:.65em 0}
.muted,.upcoming{color:${theme.muted}}
.genre-art{display:block;width:100%;height:59%;object-fit:cover;border-radius:10px;margin-top:1em}
.guide-hint{font-size:.8em;color:${theme.accent}}
.section-label{font-size:.65em;letter-spacing:.12em;color:${theme.accent};margin-top:1.1em;margin-bottom:.3em}
.upcoming{padding:.45em 0;border-top:1px solid ${theme.track};font-size:.72em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.upcoming-time{display:inline-block;color:${theme.accent};margin-right:.8em;font-size:.9em}
footer{color:${theme.muted};padding-top:1vh;font-size:.7em}
#player{position:fixed;top:0;left:0;right:0;bottom:0;width:100%;height:100%;background:#000}
/* Keep the real video under the channel panel; use translucent surfaces,
   not opacity on text, across the full viewport. */
#browser.player-overlay{position:fixed;z-index:3;left:0;top:0;right:0;bottom:0;width:100%;height:100%;display:flex;flex-direction:column;padding:2vh 2vw;background:rgba(7,20,39,.52);text-shadow:0 1px 3px #000}
.player-overlay .heading{height:9vh;flex-shrink:0}
.player-overlay .heading h1{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:1.15em}
.player-overlay #counter{margin:0 1vw;color:#F1F5FA;white-space:nowrap}
#overlay-close{font-size:1.1em;line-height:1;padding:.35em .6em;background:rgba(9,13,21,.65)}
#overlay-axis{display:flex;height:5vh;flex-shrink:0;align-items:stretch;color:#E2E8F0;font-size:.73em}
.overlay-axis-left{width:24%;flex-shrink:0;display:flex;align-items:center;padding:0 .7vw;font-weight:bold}
#overlay-axis-ticks{flex:1;position:relative;min-width:0}
.axis-tick{position:absolute;top:48%;transform:translateX(-50%);white-space:nowrap;z-index:2}
.axis-tick.first{transform:none}
.axis-tick.last{transform:translateX(-100%)}
#overlay-axis-now,#overlay-now-line{position:absolute;top:0;bottom:0;width:2px;transform:translateX(-1px);background:#FFD38A;pointer-events:none}
#overlay-axis-now{z-index:3}
.now-label{position:absolute;top:0;left:0;transform:translateX(-50%);white-space:nowrap;font-size:.84em;color:#FFD38A;font-weight:bold;background:rgba(7,20,39,.65);padding:0 .25em}
#overlay-now-line{z-index:2}
.player-overlay .columns{height:auto;flex:1;min-height:0}
.player-overlay #list{width:100%;outline:none}
.player-overlay #guide{display:none}
.player-overlay .channel{background:rgba(24,43,65,.38);border:0;border-radius:4px;padding:0}
.player-overlay .channel.active{background:rgba(22,79,79,.62);box-shadow:inset 0 0 0 2px ${theme.accent}}
.player-overlay .channel > .number,.player-overlay .channel > .logo,.player-overlay .channel > .label{display:none!important}
.overlay-channel{width:24%;flex-shrink:0;display:flex;align-items:center;padding:0 .7vw;min-width:0;height:100%;border-right:1px solid rgba(226,232,240,.3)}
.overlay-number{width:2.2em;flex-shrink:0;text-align:center;color:#E2E8F0;font-size:.78em}
.overlay-channel-name{margin-left:.35vw;font-size:.87em;font-weight:bold;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.player-overlay .channel.playing .overlay-number{color:${theme.accent};font-weight:bold}
.player-overlay .channel.playing .overlay-number:before{content:'● ';font-size:.65em}
.timeline{position:relative;flex:1;min-width:0;height:100%;background-image:linear-gradient(to right,rgba(226,232,240,.16) 1px,transparent 1px);background-size:16.6666667% 100%}
.programme-cell{position:absolute;top:4px;bottom:4px;padding:0;overflow:hidden;background:rgba(7,21,40,.34);border-right:1px solid rgba(226,232,240,.35);display:flex;align-items:center;color:#F1F5FA;font-size:.76em;min-width:0}
.programme-cell.current{background:rgba(12,86,86,.74);font-weight:bold}
.programme-cell.untimed{color:#E2E8F0;background:rgba(9,13,21,.25);border-right:0}
.programme-cell span{padding:0 .4vw;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.2;max-height:2.4em;word-break:break-word}
#overlay-hint{color:#E2E8F0;flex-shrink:0}
#overlay-empty{position:absolute;top:0;left:0;padding:1em;font-size:.85em;color:#F1F5FA}
@media (max-aspect-ratio:1/1){#browser.player-overlay{font-size:3.3vw}.player-overlay .heading{height:8vh}}

video{width:100%;height:100%;object-fit:fill}
.playerbar{position:absolute;bottom:0;left:0;right:0;min-height:20vh;padding:2.5em 4vw 1em;display:flex;align-items:flex-end;justify-content:space-between;background:transparent url('/msx/art/live-shade.png') center bottom/100% 100% no-repeat}
.player-details{min-width:0;max-width:75%}
.player-actions{display:flex;flex-shrink:0}
.player-actions button{margin-left:.5em}
#player-title{display:block;margin:.2em 0;font-size:1.3em}
#player-programme{font-size:.85em;color:${theme.muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#player-info{position:absolute;left:0;right:0;bottom:0;width:100%;padding:1.2vw 4vw;background:rgba(9,13,21,.20);border:0;border-radius:0;max-height:65vh;overflow:hidden;text-shadow:0 1px 3px #000,0 0 5px #000}
#info-channel{margin:.35em 0;font-size:1.4em}
#info-programme{margin:.3em 0;font-size:1.05em}
#info-description{font-size:.85em;line-height:1.4;max-height:7em;overflow:auto;color:#F1F5FA}
#info-favorite{background:rgba(22,69,63,.45);border-color:${theme.accent};color:#F1F5FA;margin-right:1em}
#info-favorite:disabled{opacity:.55}
.info-hint{margin-top:.8em;font-size:.68em;color:#F1F5FA}
#info-favorite{text-shadow:0 1px 3px #000}
header button:focus,.key-active{outline:2px solid ${theme.accent};background:${theme.accentSurface};color:#fff}
.header-focused .channel.active{border-color:${theme.background};box-shadow:none;background:${theme.surface}}
#search-screen{padding:2vh 4vw}
#search-query{height:7vh;padding:1vh 1vw;background:${theme.panel};border:1px solid ${theme.track};border-radius:10px;font-size:1.15em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.search-columns{position:relative;height:62vh;margin-top:2vh}
#search-keys{position:absolute;left:0;top:0;width:56%;height:100%}
#search-preview{position:absolute;right:0;top:0;width:42%;height:100%;padding:1vw;background:${theme.panel};border:1px solid ${theme.track};border-radius:12px;overflow:hidden}
.keyboard-row{white-space:nowrap;margin-bottom:1.2vh;text-align:center;font-size:0}
.keyboard-row button{display:inline-block;height:9vh;margin:0 .35%;padding:0;font-size:1.65vw;vertical-align:middle;border-radius:9px;background:${theme.surface};border:1px solid ${theme.track}}
.keyboard-ru .keyboard-row button{width:7.63%}
.keyboard-en .keyboard-row button{width:9.3%}
.keyboard-num .keyboard-row button{width:19.3%}
#search-keys .keyboard-actions{margin-top:2vh;padding-top:1.5vh;border-top:1px solid ${theme.track}}
#search-keys .keyboard-actions button{width:19.3%;height:8vh;font-size:1.2vw;background:${theme.utility}}
#search-keys .keyboard-row button.key-active{background:${theme.accentSurface};border-color:${theme.accent};outline:2px solid ${theme.accent};color:#fff}
#search-keys .keyboard-actions button:last-child{color:${theme.accent}}
#search-preview button{display:block;width:100%;height:8vh;margin-bottom:1vh;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#search-preview p{font-size:.85em;color:${theme.muted}}
#status{position:fixed;bottom:1vh;left:4vw;color:#FFD38A;pointer-events:none;z-index:5}
`;
