const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const HOUR = 3600000;
const genres = {12:'Приключения',14:'Фэнтези',16:'Анимация',18:'Драма',27:'Ужасы',28:'Боевик',
  35:'Комедия',36:'История',37:'Вестерн',53:'Триллер',80:'Криминал',99:'Документальный',
  878:'Фантастика',9648:'Детектив',10402:'Музыка',10749:'Мелодрама',10751:'Семейный',
  10752:'Военный',10759:'Приключения',10762:'Детский',10765:'Фантастика',10768:'Военный'};
const clean = (x, max) => typeof x === 'string' ? x.replace(/\s+/g,' ').trim().slice(0,max) : '';
const image = (path,size) => typeof path==='string' && /^\/[a-z\d_-]+\.(?:png|jpe?g|webp)$/i.test(path) ? IMG+size+path : null;
const date = ms => new Date(ms).toISOString().slice(0,10);
function cards(input, tv, bounds) {
  const results=[], seen=new Set();
  for(const x of input) {
    if (!x || x.adult || !Number.isSafeInteger(x.id) || x.id<1 || seen.has(x.id)) continue;
    const title=clean(tv ? x.name || x.original_name : x.title || x.original_title,160);
    const released=clean(tv ? x.first_air_date : x.release_date,10);
    if (!title || (bounds && (!/^\d{4}-\d{2}-\d{2}$/.test(released) || released < bounds[0] || released > bounds[1]))) continue;
    seen.add(x.id);
    results.push({id:x.id,title,
      year:/^\d{4}-/.test(released) ? released.slice(0,4) : '',
      genre:Array.isArray(x.genre_ids) ? x.genre_ids.map(id=>genres[id]).find(Boolean) || '' : '',
      rating:x.vote_count>0 && Number.isFinite(x.vote_average) && x.vote_average>0 && x.vote_average<=10 ? x.vote_average : null,
      description:clean(x.overview,640),
      image:image(x.backdrop_path,'w300') || image(x.poster_path,'w342'),
      backdrop:image(x.backdrop_path,'w780') || image(x.poster_path,'w500')});
    if (results.length===12) break;
  }
  return results;
}

export function createCinemaCatalog(token, fetcher=fetch, now=Date.now) {
  let snapshot, pending, retryAt=0;
  async function get(path, filters={}) {
    const query=new URLSearchParams({language:'ru-RU',...filters});
    const response=await fetcher(API+path+'?'+query,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},
      redirect:'error', signal:AbortSignal.timeout(4500)});
    if (!response.ok) throw new Error('TMDB unavailable');
    const data=await response.json();
    if (!Array.isArray(data?.results)) throw new Error('Invalid TMDB data');
    return data.results.slice(0,30);
  }
  async function refresh() {
    try {
      const current=now(), upper=date(current), lower=date(current-60*24*HOUR);
      const data=await Promise.allSettled([
        get('/trending/movie/week'),
        get('/trending/tv/week'),
        get('/discover/movie',{'primary_release_date.gte':lower,'primary_release_date.lte':upper,
          'sort_by':'popularity.desc',include_adult:'false',include_video:'false'})
      ]);
      if (data.some(result=>result.status==='rejected')) throw new Error('Incomplete TMDB catalog');
      snapshot={updatedAt:new Date(now()).toISOString(),asOf:now(),rows:[
        {id:'movies',title:'Фильмы недели',items:cards(data[0].value,false)},
        {id:'series',title:'Сериалы недели',items:cards(data[1].value,true)},
        {id:'new',title:'Недавно вышло',items:cards(data[2].value,false,[lower,upper])}
      ]};
    } catch { retryAt=now()+5*60000; }
  }
  return async () => {
    if ((!snapshot || now()-snapshot.asOf>=6*HOUR) && now()>=retryAt) {
      if (!pending) pending=refresh().finally(()=>{pending=null;});
      await pending;
    }
    if (!snapshot || now()-snapshot.asOf>=48*HOUR) return null;
    return {updatedAt:snapshot.updatedAt,stale:now()-snapshot.asOf>=6*HOUR,rows:snapshot.rows};
  };
}

export const cinemaAssets = new Map([
  ['/msx/cinema', ['cinema.html','text/html']],
  ['/msx/cinema/ui.css', ['cinema.css','text/css']],
  ['/msx/cinema/ui.js', ['cinema.js','text/javascript']],
  ['/msx/cinema/tmdb.svg', ['tmdb.svg','image/svg+xml']]
]);

export const cinemaCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://image.tmdb.org; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
