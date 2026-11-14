const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { installPosterSeeds } = require('./poster-cache.cjs');

// Image codec is injected; tests exercise installer checks and disk effects.
function fakeSharp(buffer) {
  let width = 500, format = 'jpeg';
  return {
    async metadata() { if (buffer.toString() !== 'valid-image') throw Error('decode failure'); return { width: 500, height: 750, format: 'jpeg' }; },
    resize(options) { width = options.width; return this; },
    toFormat(value) { format = value; return this; },
    async toBuffer() { return Buffer.from(`${format}:${width}`); },
  };
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'overrated-poster-cache-test-'));
  const seedDir = path.join(root, 'seeds'), cacheRoot = path.join(root, 'cache');
  await fs.mkdir(seedDir);
  t.after(async () => {
    const resolved = path.resolve(root), temp = path.resolve(os.tmpdir());
    assert.ok(resolved.startsWith(temp + path.sep) && path.basename(resolved).startsWith('overrated-poster-cache-test-'));
    await fs.rm(resolved, { recursive: true, force: true });
  });
  const buffer = Buffer.from('valid-image'), seed = { file: 'new.jpg', bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex') };
  const writeManifest = entries => fs.writeFile(path.join(seedDir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, files: entries }));
  await fs.writeFile(path.join(seedDir, seed.file), buffer); await writeManifest([seed]);
  return { seedDir, cacheRoot, seed, writeManifest,
    options: { seedDir, cacheRoot, movies: [{ posterUrl: '/api/poster/new.jpg' }], sharp: fakeSharp } };
}

test('installs exactly three variants and second run preserves existing cache bytes', async t => {
  const f = await fixture(t);
  const result = await installPosterSeeds(f.options);
  assert.equal(result.created, 3); assert.equal(result.variants, 3);
  for (const size of [185, 342, 500]) assert.equal(await fs.readFile(path.join(f.cacheRoot, String(size), 'api/poster/new.jpg'), 'utf8'), `jpeg:${size}`);
  // Existing valid files are authoritative, even when their encoding differs.
  await fs.writeFile(path.join(f.cacheRoot, '185/api/poster/new.jpg'), 'existing-cache');
  assert.equal((await installPosterSeeds(f.options)).created, 0);
  assert.equal(await fs.readFile(path.join(f.cacheRoot, '185/api/poster/new.jpg'), 'utf8'), 'existing-cache');
});

test('missing seed fails preflight without touching old cached poster', async t => {
  const f = await fixture(t);
  await installPosterSeeds(f.options);
  const old = path.join(f.cacheRoot, '500/api/poster/new.jpg');
  const before = await fs.readFile(old);
  await assert.rejects(installPosterSeeds({ ...f.options,
    movies: [...f.options.movies, { posterUrl: '/api/poster/absent.jpg' }] }), /no bundled seed/);
  assert.deepEqual(await fs.readFile(old), before);
});

test('corrupt source checksum and invalid image block installation', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.seedDir, 'new.jpg'), 'invalid-img');
  await assert.rejects(installPosterSeeds(f.options), /checksum mismatch/);
  const invalid = Buffer.from('invalid-img');
  await f.writeManifest([{ ...f.seed, bytes: invalid.length, sha256: createHash('sha256').update(invalid).digest('hex') }]);
  await assert.rejects(installPosterSeeds(f.options), /decode failure/);
  await assert.rejects(fs.stat(path.join(f.cacheRoot, '500/api/poster/new.jpg')), { code: 'ENOENT' });
});

test('unsafe catalog and manifest paths are rejected before writing posters', async t => {
  const f = await fixture(t);
  await assert.rejects(installPosterSeeds({ ...f.options, movies: [{ posterUrl: '/api/poster/../../outside.jpg' }] }), /Unsafe catalog/);
  await f.writeManifest([{ ...f.seed, file: '../outside.jpg' }]);
  await assert.rejects(installPosterSeeds(f.options), /Invalid poster seed entry/);
});

test('zero-byte variant is restored while other sizes remain unchanged', async t => {
  const f = await fixture(t); await installPosterSeeds(f.options);
  await fs.writeFile(path.join(f.cacheRoot, '342/api/poster/new.jpg'), '');
  assert.equal((await installPosterSeeds(f.options)).created, 1);
  assert.equal(await fs.readFile(path.join(f.cacheRoot, '342/api/poster/new.jpg'), 'utf8'), 'jpeg:342');
});

test('umask 077 still produces readable new variants without widening existing permissions',
  { skip: process.platform === 'win32', concurrency: false }, async t => {
    const f = await fixture(t);
    const previousUmask = process.umask(0o077);
    try {
      await installPosterSeeds(f.options);
      assert.equal((await fs.stat(f.cacheRoot)).mode & 0o777, 0o755);
      for (const size of [185, 342, 500]) {
        const directory = path.join(f.cacheRoot, String(size), 'api', 'poster');
        for (const part of [String(size), path.join(String(size), 'api'), path.join(String(size), 'api', 'poster')]) {
          assert.equal((await fs.stat(path.join(f.cacheRoot, part))).mode & 0o777, 0o755);
        }
        assert.equal((await fs.stat(path.join(directory, 'new.jpg'))).mode & 0o777, 0o644);
      }
      const existingDirectory = path.join(f.cacheRoot, '185');
      const existingFile = path.join(existingDirectory, 'api', 'poster', 'new.jpg');
      await fs.chmod(existingDirectory, 0o750);
      await fs.chmod(existingFile, 0o600);
      assert.equal((await installPosterSeeds(f.options)).created, 0);
      assert.equal((await fs.stat(existingDirectory)).mode & 0o777, 0o750);
      assert.equal((await fs.stat(existingFile)).mode & 0o777, 0o600);
    } finally { process.umask(previousUmask); }
  });
