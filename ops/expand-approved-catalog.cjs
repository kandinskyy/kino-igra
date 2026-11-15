// Explicit, resumable offline import. Never executed by the application server.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
require('../backend/node_modules/dotenv').config({path:path.join(root,'.env'),quiet:true});
const plan=require('../shared/catalog-expansion-20261115.json');
const dir=path.join(root,'design-previews/catalog-expansion-20261115');
fs.mkdirSync(dir,{recursive:true});
const cachePath=path.join(root,'backend/.state/catalog-expansion-cache.json');
fs.mkdirSync(path.dirname(cachePath),{recursive:true});
const cache=fs.existsSync(cachePath)?JSON.parse(fs.readFileSync(cachePath,'utf8')):{};
 const norm=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]/gu,'');
async function api(endpoint,params={}){
 const key=endpoint+'?'+new URLSearchParams({language:'ru-RU',...params});
 if(cache[key])return cache[key];
 if(!process.env.TMDB_API_KEY)throw Error('TMDB_API_KEY unavailable');
 for(let attempt=0;attempt<3;attempt++){
  try{
   const response=await fetch('https://api.themoviedb.org/3/'+key+'&api_key='+process.env.TMDB_API_KEY,{signal:AbortSignal.timeout(20000)});
   if(!response.ok)throw Error('TMDB HTTP '+response.status);
   const value=await response.json();cache[key]=value;fs.writeFileSync(cachePath,JSON.stringify(cache));return value;
  }catch{if(attempt===2)throw Error('Metadata request failed: '+endpoint);}
 }
}
async function resolve(work){
 const type=work.category==='films'?'movie':'tv';
 const search=work.tmdbId?{results:[{id:work.tmdbId,original_name:work.query,first_air_date:String(work.searchYear||work.year)}]}:await api('search/'+type,{query:work.query,include_adult:'false',language:'en-US'});
 const yearMatches=(search.results||[]).filter(r=>(r.release_date||r.first_air_date||'').slice(0,4)===String(work.searchYear||work.year));
 const exact=yearMatches.filter(r=>[r.title,r.name,r.original_title,r.original_name].filter(Boolean).some(t=>norm(t)===norm(work.query)||norm(t)===norm(work.title)));
 const candidates=exact.length?exact:yearMatches;
 if(candidates.length!==1)return {requested:work,error:'Ambiguous or absent exact year',candidates:(search.results||[]).slice(0,8).map(r=>({id:r.id,title:r.title||r.name,original:r.original_title||r.original_name,date:r.release_date||r.first_air_date}))};
 const d=await api(type+'/'+candidates[0].id,{append_to_response:'images',include_image_language:'ru,en,null'});
 if((d.release_date||d.first_air_date||'').slice(0,4)!==String(work.searchYear||work.year))throw Error('Unexpected release year: '+work.title);
 if(d.adult||!d.poster_path)throw Error('No suitable poster: '+work.title);
 const animated=d.genres?.some(g=>g.id===16);
 const actualCategory=type==='movie'?'films':animated?(d.original_language==='ja'||d.origin_country?.includes('JP')?'anime':'cartoons'):'series';
 if(actualCategory!==work.category)return {requested:work,error:'Category mismatch',actualCategory,tmdbId:d.id};
 const ru=(d.images?.posters||[]).filter(p=>p.iso_639_1==='ru'&&p.aspect_ratio>.55&&p.aspect_ratio<.8);
 ru.sort((a,b)=>(b.file_path===d.poster_path)-(a.file_path===d.poster_path)||b.vote_count-a.vote_count||b.vote_average-a.vote_average||b.width-a.width);
 const poster=ru[0]?.file_path||d.poster_path;
 const start=String(work.year);
 const end=type==='movie'?null:d.in_production||['Returning Series','In Production','Planned'].includes(d.status)?'...':(d.last_air_date||d.first_air_date).slice(0,4);
 return {requested:work,matchedName:d.original_title||d.original_name,record:{id:`tmdb-${type}-${d.id}`,title:`${work.title} (${type==='movie'?start:start+' - '+end})`,category:work.category,tmdbId:d.id,mediaType:type,posterUrl:'/api/poster'+poster,posterLanguage:ru.length?'ru':((d.images?.posters||[]).find(p=>p.file_path===poster)?.iso_639_1||null),rating:d.vote_average,voteCount:d.vote_count,originCountries:d.origin_country||d.production_countries?.map(c=>c.iso_3166_1)||[],curated:true,sourceUrl:`https://www.themoviedb.org/${type}/${d.id}`}};
}
async function main(){
 const original=JSON.parse(fs.readFileSync(path.join(root,'backend/movies.json'),'utf8'));
 const results=[];let cursor=0;
 async function worker(){while(cursor<plan.works.length){const work=plan.works[cursor++];try{results.push(await resolve(work));}catch(e){results.push({requested:work,error:e.message});}}}
 await Promise.all([worker(),worker()]);
 results.sort((a,b)=>plan.works.indexOf(a.requested)-plan.works.indexOf(b.requested));
 const identities=new Map(original.map(m=>[`${m.mediaType}:${m.tmdbId}`,m]));
 const additions=[],skipped=[],unresolved=[];
 for(const result of results){
  if(!result.record){unresolved.push(result);continue;}
  const r=result.record,key=`${r.mediaType}:${r.tmdbId}`;
  if(identities.has(key)){skipped.push({requested:result.requested.title,existing:identities.get(key).title,tmdbId:r.tmdbId});continue;}
  // Same title/year in the same medium can be a translated duplicate: never silently add it.
  const conflicting=original.find(m=>m.mediaType===r.mediaType&&norm(m.title)===norm(r.title));
  if(conflicting){unresolved.push({...result,error:'Title collision with different TMDB identity'});continue;}
  identities.set(key,r);additions.push(r);
 }
 const report={requested:plan.works.length,additions,skipped,unresolved,matches:results.filter(r=>r.record).map(r=>({title:r.requested.title,matchedName:r.matchedName,tmdbId:r.record.tmdbId,mediaType:r.record.mediaType}))};
 fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
 if(process.argv.includes('--apply')){
  if(unresolved.length)throw Error('Resolve all unmatched works before applying');
  const collectionPath=path.join(root,'shared/superhero-catalog.json');
  const collection=JSON.parse(fs.readFileSync(collectionPath,'utf8'));
  for(const work of plan.works.filter(w=>w.franchise)){
   const record=identities.get(`${work.mediaType}:${work.tmdbId}`);
   if(!collection.works.some(w=>w.id===record.id))collection.works.push({id:record.id,title:record.title,franchise:work.franchise});
  }
  fs.writeFileSync(path.join(root,'backend/movies.json'),JSON.stringify([...original,...additions],null,2)+'\n');
  fs.writeFileSync(collectionPath,JSON.stringify(collection,null,2)+'\n');
 }
 console.log(JSON.stringify({requested:plan.works.length,added:additions.length,alreadyPresent:skipped.length,unresolved:unresolved.length,applied:process.argv.includes('--apply')&&unresolved.length===0}));
 if(unresolved.length)console.log(JSON.stringify(unresolved));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
