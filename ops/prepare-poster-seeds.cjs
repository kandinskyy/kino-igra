// Local preparation only: supply missing nginx cache sources with a release.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const report = require('../docs/diagnostics/poster-audit-20261113.json');
const destination = path.join(__dirname, 'poster-seed');
fs.mkdirSync(destination, { recursive: true });
const missing = report.records.filter(x => x.proxy.status === 404);
let cursor = 0;
const manifest = { schemaVersion: 1, files: [] };
async function worker() {
  while (cursor < missing.length) {
    const movie = missing[cursor++], file = movie.posterUrl.split('/').at(-1);
    if (!/^[A-Za-z0-9_-]+\.jpg$/.test(file)) throw Error('Unexpected poster filename');
    const output = path.join(destination, file);
    let buffer = fs.existsSync(output) ? fs.readFileSync(output) : null;
    if (!buffer) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch('https://image.tmdb.org/t/p/w500/' + file,
            { signal: AbortSignal.timeout(18000) });
          if (response.status === 429) throw Error('Rate limited; stop preparation');
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) throw Error('Image response invalid');
          buffer = Buffer.from(await response.arrayBuffer());
          break;
        } catch (error) {
          if (attempt === 2 || error.message.startsWith('Rate limited')) throw error;
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
        }
      }
    }
    if (buffer.length > 2 * 1024 * 1024 || !buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) throw Error('Invalid JPEG source');
    if (!fs.existsSync(output)) {
      fs.writeFileSync(output + '.tmp', buffer);
      fs.renameSync(output + '.tmp', output);
    }
    manifest.files.push({ file, sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      bytes: buffer.length, movieId: movie.id, title: movie.title, tmdbId: movie.tmdbId,
      sourceUrl: 'https://image.tmdb.org/t/p/w500/' + file });
  }
}
(async () => {
  await Promise.all([worker(), worker()]);
  manifest.files.sort((a, b) => a.file.localeCompare(b.file));
  fs.writeFileSync(path.join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ prepared: manifest.files.length, bytes: manifest.files.reduce((sum, x) => sum + x.bytes, 0) }));
})().catch(error => { console.error(error.name + ': ' + error.message); process.exitCode = 1; });
