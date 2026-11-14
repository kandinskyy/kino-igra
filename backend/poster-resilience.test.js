const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');

test('a burst of 24 different uncached posters is queued instead of losing images', async () => {
  const app = express(), server = http.createServer(app);
  const movies = Array.from({ length: 24 }, (_, i) => ({ posterUrl: `/api/poster/p${i}.jpg` }));
  let active = 0, peak = 0;
  require('./http-service')({ app, server: { listen() {} }, movies,
    fetchPoster: async () => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 60));
      active--;
      return { data: Buffer.from([255, 216, 255]), headers: { 'content-type': 'image/jpeg' } };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const statuses = await Promise.all(movies.map(async movie => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${movie.posterUrl}?w=342`);
      await response.arrayBuffer(); return response.status;
    }));
    assert.equal(statuses.filter(status => status === 200).length, 24, JSON.stringify(statuses));
    assert.ok(peak <= 16, `unbounded upstream requests: ${peak}`);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('upstream failure frees a slot and permits a subsequent retry', async () => {
  const app = express(), server = http.createServer(app);
  const movies = Array.from({ length: 24 }, (_, i) => ({ posterUrl: `/api/poster/p${i}.jpg` }));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const attempts = new Map();
  let active = 0, peak = 0;
  require('./http-service')({ app, server: { listen() {} }, movies,
    fetchPoster: async file => {
      const attempt = (attempts.get(file) || 0) + 1; attempts.set(file, attempt);
      active++; peak = Math.max(peak, active);
      try {
        await gate;
        if (file === 'p0.jpg' && attempt === 1) throw Error('Temporary upstream failure');
        return { data: Buffer.from([255, 216, 255]), headers: { 'content-type': 'image/jpeg' } };
      } finally { active--; }
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const batch = Promise.all(movies.map(async movie => {
      const response = await fetch(base + movie.posterUrl); await response.arrayBuffer(); return response.status;
    }));
    // Let the HTTP handlers enqueue the burst before finishing the upstream work.
    await new Promise(resolve => setTimeout(resolve, 70)); release();
    const statuses = await batch;
    assert.equal(statuses.filter(status => status === 200).length, 23);
    assert.equal(statuses.filter(status => status === 502).length, 1);
    assert.ok(peak <= 16);
    const retried = await fetch(base + movies[0].posterUrl);
    assert.equal(retried.status, 200); await retried.arrayBuffer();
    assert.equal(attempts.get('p0.jpg'), 2);
  } finally { release(); await new Promise(resolve => server.close(resolve)); }
});

test('pending queue is capped at 128 unique posters and overflow is not cached', async () => {
  const app = express(), server = http.createServer(app);
  const movies = Array.from({ length: 129 }, (_, i) => ({ posterUrl: `/api/poster/p${i}.jpg` }));
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let active = 0, peak = 0;
  require('./http-service')({ app, server: { listen() {} }, movies,
    fetchPoster: async () => {
      active++; peak = Math.max(peak, active);
      try {
        await gate;
        return { data: Buffer.from([255, 216, 255]), headers: { 'content-type': 'image/jpeg' } };
      } finally { active--; }
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const timeout = setTimeout(release, 2500);
  try {
    const replies = await Promise.all(movies.map(async movie => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${movie.posterUrl}`);
      const result = { status: response.status, retry: response.headers.get('retry-after'), cache: response.headers.get('cache-control') };
      if (response.status === 503) release();
      await response.arrayBuffer(); return result;
    }));
    const rejected = replies.filter(response => response.status === 503);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].retry, '2');
    assert.equal(rejected[0].cache, 'no-store');
    assert.equal(replies.filter(response => response.status === 200).length, 128);
    assert.ok(peak <= 16);
  } finally { clearTimeout(timeout); release(); await new Promise(resolve => server.close(resolve)); }
});

test('synchronous upstream throws do not leak the pending entry or worker slot', async () => {
  const app = express(), server = http.createServer(app);
  let calls = 0;
  require('./http-service')({ app, server: { listen() {} }, movies: [{ posterUrl: '/api/poster/sync.jpg' }],
    fetchPoster: () => {
      if (++calls === 1) throw Error('Synchronous upstream failure');
      return Promise.resolve({ data: Buffer.from([255, 216, 255]), headers: { 'content-type': 'image/jpeg' } });
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/poster/sync.jpg`;
  try {
    const failed = await fetch(url); assert.equal(failed.status, 502); await failed.arrayBuffer();
    assert.equal(failed.headers.get('cache-control'), 'no-store');
    const retried = await fetch(url); assert.equal(retried.status, 200); await retried.arrayBuffer();
    assert.equal(calls, 2);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
