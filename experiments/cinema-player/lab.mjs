import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const DEMO = Object.freeze({id:'demo-flower',title:'Тестовое видео',description:'MDN CC0 · тест совместимости HTML5',sources:[{label:'MP4',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'},{label:'WebM',url:'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm'}]});
export function createPlayerLab() {
  const routes=new Map([
    ['/',['player.html','text/html']],
    ['/player.js',['player.js','text/javascript']],
    ['/player.css',['player.css','text/css']]
  ]);
  return createServer(async (req,res)=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src https://interactive-examples.mdn.mozilla.net; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
    function send(code,type,body){res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});res.end(body);}
    if(req.method!=='GET')return send(405,'text/plain','Method not allowed');
    if(req.url==='/catalog.json')return send(200,'application/json',JSON.stringify({provider:'demo',items:[DEMO]}));
    const route=routes.get(req.url);
    if(!route)return send(404,'text/plain','Not found');
    try{send(200,route[1],await readFile(new URL(route[0],import.meta.url)));}catch{send(500,'text/plain','Lab asset unavailable');}
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const host=process.env.CINEMA_LAB_HOST||'127.0.0.1';
  const port=Number(process.env.CINEMA_LAB_PORT||8898);
  createPlayerLab().listen(port,host,()=>console.log('Cinema player lab on '+host+':'+port));
}
