import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import {
  bumpCacheVersion,
  cacheVersion,
  cachedBytes,
  cachedJson,
  createMemoryStore,
} from '../src/server/redis.ts';
import { detectImageType, encodePatientWebp } from '../src/server/webp.ts';

test('Redis cache wrapper caches JSON, bytes and versioned invalidation cleanly', async () => {
  const store = createMemoryStore();
  let calls = 0;
  const first = await cachedJson('patients:page:0', 30, async () => {
    calls += 1;
    return { count: 11, names: ['Arindam', 'Ayan'] };
  }, store);
  assert.equal(first.hit, false);
  assert.equal(first.value.count, 11);

  const second = await cachedJson('patients:page:0', 30, async () => {
    calls += 1;
    return { count: 99, names: [] };
  }, store);
  assert.equal(second.hit, true);
  assert.deepEqual(second.value, { count: 11, names: ['Arindam', 'Ayan'] });
  assert.equal(calls, 1);

  assert.equal(await cacheVersion('directory', store), 0);
  await bumpCacheVersion(['directory'], store);
  assert.equal(await cacheVersion('directory', store), 1);

  let binaryCalls = 0;
  const bufA = await cachedBytes('photo:1', 30, async () => {
    binaryCalls += 1;
    return Buffer.from('webp-fixture');
  }, store);
  const bufB = await cachedBytes('photo:1', 30, async () => {
    binaryCalls += 1;
    return Buffer.from('other');
  }, store);
  assert.equal(bufA.hit, false);
  assert.equal(bufB.hit, true);
  assert.equal(bufB.bytes.toString(), 'webp-fixture');
  assert.equal(binaryCalls, 1);
});

test('encodePatientWebp converts PNG and JPEG inputs into valid resized WebP buffers', async () => {
  const png = readFileSync('public/app-icon-512.png');
  assert.equal(detectImageType(png), 'image/png');
  const webp = await encodePatientWebp(png, { width: 128, quality: 82 });
  assert.equal(detectImageType(webp), 'image/webp');
  const meta = await sharp(webp).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 128);
  assert.equal(meta.height, 128);

  const jpeg = await sharp(png).jpeg({ quality: 90 }).toBuffer();
  assert.equal(detectImageType(jpeg), 'image/jpeg');
  const fromJpeg = await encodePatientWebp(jpeg, { width: 96 });
  assert.equal(detectImageType(fromJpeg), 'image/webp');
});
