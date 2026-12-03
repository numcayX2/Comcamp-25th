import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LEGACY_SIZE_CHEST,
  SHIRT_SIZES,
  SIZE_CHEST,
  SIZE_LENGTH,
  SHIRT_CHART,
  describeShirtResize,
  restoreDraftShirtSize,
} from './shirt-size.ts';

test('the chart is the factory chart v2 (S–4XL, inches)', () => {
  assert.deepEqual(SHIRT_SIZES, ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL']);
  assert.deepEqual(SIZE_CHEST, { S: 34, M: 36, L: 40, XL: 44, '2XL': 48, '3XL': 52, '4XL': 56 });
  assert.deepEqual(SIZE_LENGTH, { S: 24, M: 26, L: 28, XL: 30, '2XL': 32, '3XL': 34, '4XL': 35 });
  assert.equal(SIZE_LENGTH['4XL'], 35);
  assert.equal(LEGACY_SIZE_CHEST.XS, undefined);
  assert.equal(Object.keys(LEGACY_SIZE_CHEST).length, 9);
});

test('describeShirtResize: same chest, no follow-up', () => {
  assert.deepEqual(describeShirtResize('L', 'XL'), {
    from: 'L',
    to: 'XL',
    fromChest: 44,
    toChest: 44,
    needsFollowUp: false,
  });
});

test('describeShirtResize: chest changed, staff follow up', () => {
  assert.deepEqual(describeShirtResize('SSS', 'S'), {
    from: 'SSS',
    to: 'S',
    fromChest: 30,
    toChest: 34,
    needsFollowUp: true,
  });
  assert.deepEqual(describeShirtResize('4XL', '4XL'), {
    from: '4XL',
    to: '4XL',
    fromChest: 60,
    toChest: 56,
    needsFollowUp: true,
  });
});

test('describeShirtResize: nothing to explain', () => {
  assert.equal(describeShirtResize(undefined, 'M'), null);
  assert.equal(describeShirtResize(null, 'M'), null);
  assert.equal(describeShirtResize('', 'M'), null);
  assert.equal(describeShirtResize('ZZ', 'M'), null);
  assert.equal(describeShirtResize('XS', 'S'), null);
});

test('SHIRT_CHART is the version POST /api/applications requires', () => {
  assert.equal(SHIRT_CHART, 2);
});

test('restoreDraftShirtSize: a draft saved on the old chart loses its size', () => {
  // v1 drafts were saved while S meant 36" chest; restoring S now would silently mean 34".
  for (const size of ['S', 'M', 'XL', '4XL', 'SSS', 'SS']) assert.equal(restoreDraftShirtSize(1, size), '');
});

test('restoreDraftShirtSize: a current draft keeps a valid size only', () => {
  assert.equal(restoreDraftShirtSize(2, 'M'), 'M');
  assert.equal(restoreDraftShirtSize(2, '4XL'), '4XL');
  assert.equal(restoreDraftShirtSize(2, 'SSS'), '');
  assert.equal(restoreDraftShirtSize(2, ''), '');
});
