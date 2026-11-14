import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPosterRecovery } from './posterRecovery.js';

function fixture() {
  const queue = new Map(); let id = 0;
  const recovery = createPosterRecovery({
    schedule(callback, delay) { queue.set(++id, { callback, delay }); return id; },
    cancel(key) { queue.delete(key); },
  });
  const removed = [];
  const image = { src: 'https://example.test/api/poster/a.jpg?w=342',
    currentSrc: 'https://example.test/api/poster/a.jpg?w=500',
    removeAttribute(name) { assert.equal(name, 'srcset'); removed.push(name); } };
  const fail = () => recovery.onError({ currentTarget: image });
  const advance = () => { const [key, job] = queue.entries().next().value; queue.delete(key); job.callback(); };
  return { recovery, queue, image, fail, advance, removed };
}

test('transient image error retries the selected responsive size before a placeholder', () => {
  const f = fixture();
  f.fail();
  assert.equal(f.removed.length, 0, 'keep responsive selection until retry; removing it early would load the fallback size immediately');
  assert.ok(!f.image.src.includes('placeholder'));
  assert.equal(f.queue.size, 1);
  f.fail(); assert.equal(f.queue.size, 1);
  f.advance(); assert.equal(f.image.src, f.image.currentSrc);
  assert.equal(f.removed.length, 1);
  for (let i = 0; i < 2; i++) { f.fail(); f.advance(); }
  f.fail(); assert.equal(f.image.src, '/poster-placeholder.svg');
  f.fail(); assert.equal(f.queue.size, 0);
});

test('unmount cancels pending retry and prevents updates to the old movie image', () => {
  const f = fixture(); f.fail(); f.recovery.dispose();
  assert.equal(f.queue.size, 0);
  f.fail(); assert.equal(f.queue.size, 0);
});
