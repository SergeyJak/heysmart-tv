(function () {
  'use strict';
  var el=function(id){return document.getElementById(id);};
  var rows=[], row=0, column=0, detailOpen=false, busy=false;
  var status=el('status'), retry=el('retry'), parent=el('rows');
  function art(img,url) {
    img.hidden=!url;
    if(url) img.src=url; else img.removeAttribute('src');
  }
  el('backdrop').addEventListener('error',function(){this.hidden=true;});
  function active(){return rows[row] && rows[row][column];}
  function select(r,c,focus) {
    var before=active();
    if(before){before.button.tabIndex=-1;before.button.removeAttribute('aria-current');}
    row=r;column=c;
    var current=active();
    if(!current)return;
    current.button.tabIndex=0;
    current.button.setAttribute('aria-current','true');
    if(focus)current.button.focus();
    var rail=current.button.parentNode;
    // Clamp movement to this shelf, never scroll the whole page sideways.
    var bounds=current.button.getBoundingClientRect(), shelf=rail.getBoundingClientRect();
    if(bounds.left<shelf.left)rail.scrollLeft-=shelf.left-bounds.left+4;
    else if(bounds.right>shelf.right)rail.scrollLeft+=bounds.right-shelf.right+4;
  }
  function details(on) {
    var current=active();
    if(!current)return;
    detailOpen=on;
    el('detail').hidden=!on;
    el('keys').textContent=on?'Назад · К подборкам':'← ↑ ↓ → Выбор · OK Детали · Назад Выход';
    if(!on){current.button.focus();return;}
    var item=current.item;
    art(el('backdrop'),item.backdrop);
    el('title').textContent=item.title;
    el('meta').textContent=[item.year,item.genre,item.rating==null?'':'★ '+item.rating.toFixed(1).replace('.',',')].filter(Boolean).join(' · ');
    el('description').textContent=item.description||'Описания на русском пока нет.';
    el('close').focus();
  }
  function openDetails() {
    if(detailOpen)return;
    try{window.history.pushState({cinemaDetail:true},'');}catch(error){}
    details(true);
  }
  function closeDetails() {
    if(!detailOpen)return;
    if(window.history.state&&window.history.state.cinemaDetail)window.history.back();
    else details(false);
  }
  window.addEventListener('popstate',function(){if(detailOpen)details(false);});
  el('close').addEventListener('click',closeDetails);
  function node(tag,className,label){
    var d=document.createElement(tag);d.className=className;
    if(label!=null)d.textContent=label;
    return d;
  }
  function render(data) {
    parent.textContent='';rows=[];row=0;column=0;
    data.rows.forEach(function(shelf){
      var group=node('section','shelf'), heading=node('h2','',shelf.title);
      heading.id='shelf-'+shelf.id;
      group.setAttribute('aria-labelledby',heading.id);
      group.appendChild(heading);parent.appendChild(group);
      if(!shelf.items.length){group.appendChild(node('p','empty','Пока нет названий.'));return;}
      var track=node('div','row'), items=[], rowIndex=rows.length;
      rows.push(items);group.appendChild(track);
      shelf.items.forEach(function(item,index){
        var button=node('button','tile'), img=node('img','');
        img.alt='';button.type='button';button.tabIndex=-1;
        img.addEventListener('error',function(){img.hidden=true;});art(img,item.image);
        button.appendChild(img);button.appendChild(node('span','',item.title));track.appendChild(button);
        items.push({button:button,item:item});
        button.addEventListener('click',function(){select(rowIndex,index,true);openDetails();});
        button.addEventListener('focus',function(){if(row!==rowIndex||column!==index)select(rowIndex,index,false);});
      });
    });
    status.textContent=data.stale?'Показываем сохранённые подборки.':'';
    status.hidden=!data.stale;retry.hidden=true;
    if(rows.length)select(0,0,true);
  }
  function load() {
    if(busy)return;
    busy=true;status.hidden=false;status.textContent='Загружаем подборки…';retry.disabled=true;
    fetch('/msx/cinema/catalog',{credentials:'omit'}).then(function(response){
      if(!response.ok)throw Error('catalog');
      return response.json();
    }).then(render,function(){
      status.textContent='Киноафиша пока недоступна.';
      retry.hidden=false;retry.disabled=false;retry.focus();
    }).then(function(){busy=false;retry.disabled=false;});
  }
  retry.addEventListener('click',load);
  document.addEventListener('keydown',function(event){
    var key=event.key, code=event.keyCode;
    if(detailOpen){
      if(key==='Escape'||key==='Backspace'||key==='BrowserBack'||key==='GoBack'||code===10009||code===461){
        event.preventDefault();closeDetails();
      }else if(/^Arrow/.test(key||'')||(code>=37&&code<=40))event.preventDefault();
      return;
    }
    if(!active()||!(/^Arrow/.test(key||'')||(code>=37&&code<=40)))return;
    if(document.activeElement!==active().button)active().button.focus();
    event.preventDefault();
    var r=row,c=column;
    if(key==='ArrowLeft'||code===37)c--;
    if(key==='ArrowRight'||code===39)c++;
    if(key==='ArrowUp'||code===38)r--;
    if(key==='ArrowDown'||code===40)r++;
    r=Math.max(0,Math.min(rows.length-1,r));c=Math.max(0,Math.min(rows[r].length-1,c));
    select(r,c,true);
  });
  load();
}());
