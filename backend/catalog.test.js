const {test} = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('./movies.json');
const categories = require('../shared/catalog-categories.json');
const { selectedCatalog } = require('./catalog-selection');
const curatedSuperheroIds = new Set(require('../shared/superhero-catalog.json').works.map(work => work.id));
const approvedWorks = require('../shared/catalog-expansion-20261115.json').works;
const approvedIdentities = new Set(approvedWorks.map(work=>`${work.mediaType}:${work.tmdbId}`));

test('catalog identities, dates and curated additions are consistent', () => {
  assert.equal(new Set(catalog.map(m=>m.id)).size,catalog.length);
  assert.equal(new Set(catalog.map(m=>`${m.mediaType}:${m.tmdbId}`)).size,catalog.length);
  for(const category of categories) assert.ok(selectedCatalog(catalog,[category.id]).length>=5);
  for(const m of catalog) {
    assert.ok(Number.isInteger(m.tmdbId),m.title);
    assert.ok(/^\/api\/poster\/[\w-]+\.(jpg|png|webp)$/.test(m.posterUrl),m.title);
    assert.equal(m.sourceUrl,`https://www.themoviedb.org/${m.mediaType}/${m.tmdbId}`);
    assert.ok(categories.some(c=>c.id===m.category),m.title);
    assert.ok((m.category==='films' ? / \(\d{4}\)$/ : / \(\d{4} - (?:\d{4}|\.\.\.)\)$/).test(m.title),m.title);
    assert.equal(m.mediaType,m.category==='films'?'movie':'tv');
    // Popularity thresholds apply to discovery, not explicitly curated works.
    if(m.curated)assert.ok(approvedIdentities.has(`${m.mediaType}:${m.tmdbId}`),m.title);
    if(m.mediaType==='tv'&&!m.fromStream&&!curatedSuperheroIds.has(m.id)&&!m.curated) {
      assert.ok(m.rating>=7&&m.voteCount>=500,m.title);
      assert.ok(!m.originCountries.some(c=>['TR','IN'].includes(c)),m.title);
    }
  }
});

test('both approved expansions resolve once, preserve adaptations and have bundled posters',()=>{
  const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
  const seedRoot=path.join(__dirname,'../ops/poster-seed');
  const manifest=require('../ops/poster-seed/manifest.json');
  assert.equal(approvedIdentities.size,approvedWorks.length,'approval list itself must not repeat identities');
  const byIdentity=new Map(catalog.map(m=>[`${m.mediaType}:${m.tmdbId}`,m]));
  for(const work of approvedWorks){
    const record=byIdentity.get(`${work.mediaType}:${work.tmdbId}`);
    assert.ok(record,work.title);assert.equal(record.category,work.category,work.title);
    const file=record.posterUrl.split('/').at(-1),seed=manifest.files.find(s=>s.file===file);
    assert.ok(seed,work.title+' needs an offline poster seed');
    const bytes=fs.readFileSync(path.join(seedRoot,file));
    assert.equal(bytes.length,seed.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),seed.sha256);
  }
  for(const [type,id] of [['movie',911430],['tv',76479],['tv',71446],['tv',110492]]){
    assert.equal(catalog.filter(m=>m.mediaType===type&&m.tmdbId===id).length,1,`${type}:${id}`);
  }
  assert.ok(byIdentity.has('tv:37863'));assert.ok(byIdentity.has('tv:31911'),'Fullmetal Alchemist and Brotherhood remain separate');
  assert.ok(byIdentity.has('movie:22582'));assert.ok(byIdentity.has('tv:7842'),'Tom and Jerry film and TV remain separate');
});
