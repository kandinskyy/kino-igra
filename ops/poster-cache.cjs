// Install checked-in poster seeds into the existing nginx cache. No network/config changes.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');

const SIZES = [185, 342, 500];
const FILE = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
const MAX_SEED_BYTES = 2 * 1024 * 1024;

async function makeDirectory(directory) {
  try {
    await fs.mkdir(directory, { mode: 0o755 });
    // mkdir's mode is filtered by umask. Only directories created here change.
    await fs.chmod(directory, 0o755);
  } catch (error) {
    if (error.code === 'EEXIST') return;
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(directory);
    if (parent === directory) throw error;
    await makeDirectory(parent);
    await makeDirectory(directory);
  }
}

async function safeDirectory(directory, root) {
  const relative = path.relative(root, directory);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Cache directory escaped root');
  let current = root;
  for (const part of ['', ...relative.split(path.sep).filter(Boolean)]) {
    if (part) current = path.join(current, part);
    await makeDirectory(current);
    const stat = await fs.lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Unsafe cache directory');
  }
}

async function complete(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsafe cache file');
    return stat.size > 0;
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function installPosterSeeds({ movies, seedDir, cacheRoot, sharp }) {
  cacheRoot = path.resolve(cacheRoot);
  seedDir = path.resolve(seedDir);
  if (cacheRoot === path.parse(cacheRoot).root) throw Error('Refusing filesystem root as cache');
  const seedStat = await fs.lstat(seedDir);
  if (!seedStat.isDirectory() || seedStat.isSymbolicLink()) throw Error('Unsafe seed directory');
  const manifest = JSON.parse(await fs.readFile(path.join(seedDir, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw Error('Invalid poster seed manifest');
  const seeds = new Map();
  for (const seed of manifest.files) {
    if (!FILE.test(seed.file) || !/^[a-f0-9]{64}$/.test(seed.sha256) ||
      !Number.isInteger(seed.bytes) || seed.bytes < 1 || seed.bytes > MAX_SEED_BYTES || seeds.has(seed.file)) {
      throw Error('Invalid poster seed entry');
    }
    seeds.set(seed.file, seed);
  }
  const files = [...new Set(movies.map(movie => {
    if (!/^\/api\/poster\/[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(movie.posterUrl)) throw Error('Unsafe catalog poster path');
    return movie.posterUrl.slice('/api/poster/'.length);
  }))];
  await makeDirectory(path.dirname(cacheRoot));
  await safeDirectory(cacheRoot, cacheRoot);
  for (const size of SIZES) await safeDirectory(path.join(cacheRoot, String(size), 'api', 'poster'), cacheRoot);

  // Preflight all required seeds before changing any existing cache files.
  const missing = [];
  for (const file of files) {
    const sizes = [];
    for (const size of SIZES) if (!await complete(path.join(cacheRoot, String(size), 'api', 'poster', file))) sizes.push(size);
    if (!sizes.length) continue;
    const seed = seeds.get(file);
    if (!seed) throw Error(`Poster cache incomplete and no bundled seed: ${file}`);
    const source = path.join(seedDir, file), stat = await fs.lstat(source);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== seed.bytes || stat.size > MAX_SEED_BYTES) throw Error(`Invalid seed file: ${file}`);
    const buffer = await fs.readFile(source);
    if (createHash('sha256').update(buffer).digest('hex') !== seed.sha256) throw Error(`Poster seed checksum mismatch: ${file}`);
    const metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
    if (!(metadata.width > 0 && metadata.height > 0) || !['jpeg', 'png', 'webp'].includes(metadata.format)) throw Error(`Invalid seed image: ${file}`);
    missing.push({ file, sizes, buffer });
  }
  let created = 0;
  for (const { file, sizes, buffer } of missing) {
    for (const size of sizes) {
      const destination = path.join(cacheRoot, String(size), 'api', 'poster', file);
      // A concurrent run may have completed this variant after preflight.
      if (await complete(destination)) continue;
      const format = path.extname(file) === '.jpg' ? 'jpeg' : path.extname(file).slice(1);
      const output = await sharp(buffer, { limitInputPixels: 40_000_000 })
        .resize({ width: size, withoutEnlargement: true }).toFormat(format, { quality: 85 }).toBuffer();
      const temporary = destination + `.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
      try {
        await fs.writeFile(temporary, output, { flag: 'wx', mode: 0o644 });
        // nginx must be able to read the new file even when root uses umask 077.
        await fs.chmod(temporary, 0o644);
        if (!await complete(destination)) { await fs.rename(temporary, destination); created++; }
      } finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    }
  }
  for (const file of files) for (const size of SIZES) {
    if (!await complete(path.join(cacheRoot, String(size), 'api', 'poster', file))) throw Error(`Poster cache verification failed: ${size}/${file}`);
  }
  return { posters: files.length, variants: files.length * SIZES.length, created, cacheRoot };
}

module.exports = { installPosterSeeds };
if (require.main === module) {
  installPosterSeeds({ movies: require('../backend/movies.json'), seedDir: path.join(__dirname, 'poster-seed'),
    cacheRoot: '/var/cache/overrated-posters', sharp: require('/opt/overrated-tools/node_modules/sharp') })
    .then(result => console.log(`POSTER_CACHE_OK ${JSON.stringify(result)}`))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
