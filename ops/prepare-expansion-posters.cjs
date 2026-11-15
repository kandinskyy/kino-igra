// Download only posters for the explicitly approved expansion; retain older seeds.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'ops/poster-seed');
const report=require('../design-previews/catalog-expansion-20261115/report.json');
const current=require('../backend/movies.json');
const plan=require('../shared/catalog-expansion-20261115.json');
const records=[...report.additions,...current.filter(m=>plan.works.some(w=>w.mediaType===m.mediaType&&w.tmdbId===m.tmdbId))];
const manifestPath=path.join(dir,'manifest.json');
const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
const entries=new Map(manifest.files.map(s=>[s.file,s]));
let cursor=0;
async function worker(){
 while(cursor<records.length){
  const record=records[cursor++],file=record.posterUrl.split('/').at(-1);
  if(!/^[a-zA-Z0-9_-]+\.jpg$/.test(file))throw Error('Unexpected poster format: '+record.title);
  const output=path.join(dir,file),sourceUrl='https://image.tmdb.org/t/p/w500/'+file;
  let buffer=fs.existsSync(output)?fs.readFileSync(output):null;
  if(!buffer){
   for(let attempt=0;attempt<3;attempt++){
    try{
     const response=await fetch(sourceUrl,{signal:AbortSignal.timeout(20000)});
     if(!response.ok||!response.headers.get('content-type')?.startsWith('image/jpeg'))throw Error('Invalid image response');
     buffer=Buffer.from(await response.arrayBuffer());break;
    }catch{if(attempt===2)throw Error('Poster unavailable: '+record.title);}
   }
  }
  if(buffer.length<1024||buffer.length>2*1024*1024||buffer[0]!==255||buffer[1]!==216||buffer[2]!==255)throw Error('Invalid JPEG: '+record.title);
  if(!fs.existsSync(output)){fs.writeFileSync(output+'.tmp',buffer);fs.renameSync(output+'.tmp',output);}
  entries.set(file,{file,sha256:createHash('sha256').update(buffer).digest('hex'),bytes:buffer.length,movieId:record.id,title:record.title,tmdbId:record.tmdbId,sourceUrl});
 }
}
(async()=>{
 await Promise.all([worker(),worker(),worker()]);
 manifest.files=[...entries.values()].sort((a,b)=>a.file.localeCompare(b.file));
 fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');
 console.log(JSON.stringify({approvedPosters:records.length,totalBundled:manifest.files.length,bytes:manifest.files.reduce((n,s)=>n+s.bytes,0)}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
