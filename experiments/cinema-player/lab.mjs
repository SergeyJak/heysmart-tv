import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const DEMO = Object.freeze({id:'demo-flower',title:'Тестовое видео',description:'MDN CC0 · тест совместимости HTML5',sources:[{label:'MP4',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'},{label:'WebM',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'}]});
export function createPlayerLab({preview=null}={}) {
  if(preview&&(!/^[a-f0-9]{64}$/.test(preview.key)||(!preview.catalog&&(!Array.isArray(preview.items)||!preview.items.length))))throw new Error('Invalid private preview');
  const origins=preview?.catalog?'https:':preview?[...new Set(preview.items.flatMap(item=>item.sources.map(source=>{const url=new URL(source.url);if(url.protocol!=='https:'||url.username||url.password||url.hash)throw new Error('Invalid preview source');return url.origin;})))].join(' '):'https://interactive-examples.mdn.mozilla.net';
  const routes=new Map([
    ['/',['player.html','text/html']],
    ['/player.js',['player.js','text/javascript']],
    ['/player.css',['player.css','text/css']]
  ]);
  return createServer(async (req,res)=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src https:; media-src "+origins+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
    const mediaReviewMessage='Повтор заблокирован. Проверьте ответ видео в Network; точный срок ожидания неизвестен.';
    function sendMediaReview(){return send(503,'application/json',JSON.stringify({error:mediaReviewMessage,reviewRequired:true}));}
    function send(code,type,body){res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});res.end(body);}
    const bindRoute=preview?.binding&&/^\/binding\/(begin|confirm|cancel)$/.exec(req.url);
    const mediaFailureRoute=preview?.provider&&req.url==='/media-failure';
    if(req.method!=='GET'&&!((bindRoute||mediaFailureRoute)&&req.method==='POST'))return send(405,'text/plain','Method not allowed');
    if(preview){
      if(req.headers.host!=='127.0.0.1:'+req.socket.localPort||req.headers['sec-fetch-site']==='cross-site')return send(403,'text/plain','Private preview');
      if(req.method==='GET'&&req.url==='/open/'+preview.key){
        res.writeHead(303,{...headers,Location:'/', 'Set-Cookie':'cinema_preview='+preview.key+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=7200'});res.end();return;
      }
      if(!(req.headers.cookie||'').split(';').map(s=>s.trim()).includes('cinema_preview='+preview.key))return send(403,'text/plain','Open the private preview link first');
    }
    if(mediaFailureRoute){
      if(req.method!=='POST')return send(405,'text/plain','Method not allowed');
      if(req.headers.origin!=='http://127.0.0.1:'+req.socket.localPort||req.headers['x-cinema-action']!=='media-failure')return send(403,'text/plain','Private media safety');
      try{return send(200,'application/json',JSON.stringify(await preview.provider.recordMediaFailure()));}
      catch(error){return send(error.status===409?409:503,'application/json',JSON.stringify({error:'Не удалось записать паузу на сервере.'}));}
    }
    if(req.method==='GET'&&preview&&['/media-ready','/catalog.json'].includes(req.url)){
      try{if(preview.provider)await preview.provider.assertReady();}
      catch(error){
        if(error.reviewRequired)return sendMediaReview();
        const code=error.status===429?429:error.status===409?409:503;
        if((code===429||code===503)&&error.retryAfter)headers['Retry-After']=String(error.retryAfter);
        return send(code,'application/json',JSON.stringify({error:code===503&&error.retryAfter?'Короткая пауза после ошибки воспроизведения.':'Запросы к провайдеру приостановлены.',retryAfter:code===429||code===503?error.retryAfter:undefined}));
      }
      if(req.url==='/media-ready')return send(200,'application/json','{}');
    }
    if(bindRoute){
      if(req.method!=='POST')return send(405,'text/plain','Method not allowed');
      if(req.headers.origin!=='http://127.0.0.1:'+req.socket.localPort||req.headers['x-cinema-action']!=='bind')return send(403,'text/plain','Private binding');
      try{return send(200,'application/json',JSON.stringify(await preview.binding[bindRoute[1]]()));}
      catch(error){
        if(error.reviewRequired)return sendMediaReview();
        const code=error.status===429?429:error.status===409?409:error.status===503?503:502;
        if(code===429||code===503&&error.retryAfter)headers['Retry-After']=String(error.retryAfter||3600);
        return send(code,'application/json',JSON.stringify({error:code===429?'Сервер ограничил запросы. Повторите после Retry-After.':code===409?'Подтверждение не получено или код истёк.':code===503?'Короткая пауза после ошибки воспроизведения.':'Привязка недоступна.',retryAfter:code===429?(error.retryAfter||3600):code===503?error.retryAfter:undefined}));
      }
    }
    if(req.url==='/binding/status'&&preview?.binding)return send(200,'application/json',JSON.stringify({enabled:true}));
    if(preview?.catalog){
      function catalogReply(code,value){
        const retainedPageIds=preview.catalog.retainedPageIds?.();
        return send(code,'application/json',JSON.stringify({...value,retainedPageIds}));
      }
      const match=/^\/catalog\/(page|play)\/([a-f0-9]{32})$/.exec(req.url);
      if(req.method==='GET'&&req.url.startsWith('/catalog/search?')){
        try{
          const params=new URLSearchParams(req.url.slice('/catalog/search?'.length));
          if([...params.keys()].length!==1||!params.has('q'))return send(400,'application/json',JSON.stringify({error:'Некорректный запрос.'}));
          if(preview.provider)await preview.provider.assertReady();
          const result=await preview.catalog.search(params.get('q'));
          return catalogReply(200,result);
        }catch(error){
          const code=[400,404,409,429,503].includes(error.status)?error.status:502;
          if(error.retryAfter&&(code===429||code===503))headers['Retry-After']=String(error.retryAfter);
          return send(code,'application/json',JSON.stringify({error:code===400?'Введите от 2 до 100 символов.':code===404?'Поиск недоступен.':code===429?'Сервер ограничил запросы.':code===409?'Запрос уже выполняется.':'Поиск временно недоступен.',retryAfter:error.retryAfter,reviewRequired:error.reviewRequired===true}));
        }
      }
      if(req.url==='/catalog.json'||req.url==='/catalog/categories'||match){
        try{
          const body=match?await (match[1]==='page'?preview.catalog.navigate(match[2]):preview.catalog.play(match[2])):req.url==='/catalog/categories'?await preview.catalog.categories():{provider:'filmix-catalog',page:await preview.catalog.home()};
          return catalogReply(200,body);
        }catch(error){
          if(error.reviewRequired)return sendMediaReview();
          if(match&&error.status===404)return catalogReply(404,{error:'Карточка больше недоступна. Выберите другую или вернитесь назад.'});
          const code=[404,409,429,502,503].includes(error.status)?error.status:502;
          if(code===429)headers['Retry-After']=String(error.retryAfter||3600);
          return send(code,'application/json',JSON.stringify({error:code===429?'Сервер ограничил запросы. Повторите позже.':code===409?'Запрос уже выполняется.':code===404?'Раздел не найден.':code===503?'Короткая пауза после ошибки воспроизведения.':'Каталог или видео недоступны.',retryAfter:code===429?(error.retryAfter||3600):code===503?error.retryAfter:undefined}));
        }
      }
    }
    if(req.url==='/catalog.json')return send(200,'application/json',JSON.stringify(preview?{provider:'filmix-preview',items:preview.items}:{provider:'demo',items:[DEMO]}));
    const route=routes.get(req.url);
    if(!route)return send(404,'text/plain','Not found');
    try{
      const data=await readFile(new URL(route[0],import.meta.url));
      send(200,route[1],preview&&req.url==='/'?data.toString('utf8').replace('<body>','<body data-private="true">'):data);
    }catch{send(500,'text/plain','Lab asset unavailable');}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const host=process.env.CINEMA_LAB_HOST||'127.0.0.1';
  const port=Number(process.env.CINEMA_LAB_PORT||8898);
  createPlayerLab().listen(port,host,()=>console.log('Cinema player lab on '+host+':'+port));
}
