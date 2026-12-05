import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_CROP_OUTPUT,
  MAX_ZOOM,
  MIN_CROP_OUTPUT,
  MIN_ZOOM,
  clampPan,
  clampZoom,
  coverScale,
  cropRect,
  displaySize,
  outputSide,
} from './sponsor-photo-crop.ts';

const VIEW = 320;

test('coverScale takes the larger ratio so the image always fills the square', () => {
  // 900x600 is limited by its height: 320 / 600.
  assert.equal(coverScale(900, 600, VIEW), VIEW / 600);
  assert.equal(coverScale(600, 900, VIEW), VIEW / 600);
  assert.equal(coverScale(600, 600, VIEW), VIEW / 600);
  // 2000x500 is limited by its height as well.
  assert.equal(coverScale(2000, 500, VIEW), VIEW / 500);
  // 200x200 is smaller than the viewport, so it is scaled up.
  assert.equal(coverScale(200, 200, VIEW), VIEW / 200);
});

test('clampZoom keeps the zoom inside 1x..4x and survives a broken value', () => {
  assert.equal(clampZoom(1), MIN_ZOOM);
  assert.equal(clampZoom(MAX_ZOOM), MAX_ZOOM);
  assert.equal(clampZoom(0.4), MIN_ZOOM);
  assert.equal(clampZoom(9), MAX_ZOOM);
  assert.equal(clampZoom(2.5), 2.5);
  assert.equal(clampZoom(Number.NaN), MIN_ZOOM);
});

test('displaySize is the image size after cover scale and zoom', () => {
  const zoomed = displaySize({ imageWidth: 900, imageHeight: 600, viewport: VIEW, zoom: 1, offsetX: 0, offsetY: 0 });
  assert.equal(zoomed.width, 480);
  assert.equal(zoomed.height, 320);

  const twice = displaySize({ imageWidth: 900, imageHeight: 600, viewport: VIEW, zoom: 2, offsetX: 0, offsetY: 0 });
  assert.equal(twice.width, 960);
  assert.equal(twice.height, 640);

  // Never smaller than the viewport (that is what "cover" means).
  assert.ok(zoomed.width >= VIEW && zoomed.height >= VIEW);
});

test('clampPan stops panning where the image edge would leave the square', () => {
  const geometry = { imageWidth: 900, imageHeight: 600, viewport: VIEW, zoom: 1, offsetX: 0, offsetY: 0 };
  // 480x320 displayed around a 320 square: 80 px of slack horizontally, none vertically.
  assert.deepEqual(clampPan({ ...geometry, offsetX: 500, offsetY: 500 }), { x: 80, y: 0 });
  assert.deepEqual(clampPan({ ...geometry, offsetX: -500, offsetY: -500 }), { x: -80, y: 0 });
  assert.deepEqual(clampPan({ ...geometry, offsetX: 30, offsetY: 0 }), { x: 30, y: 0 });

  // Zooming out of a square crop of a square image leaves no slack at all.
  assert.deepEqual(clampPan({ imageWidth: 600, imageHeight: 600, viewport: VIEW, zoom: 1, offsetX: 40, offsetY: -40 }), { x: 0, y: 0 });
});

test('cropRect is the centred square of the source at the minimum zoom', () => {
  assert.deepEqual(cropRect({ imageWidth: 900, imageHeight: 600, viewport: VIEW, zoom: 1, offsetX: 0, offsetY: 0 }), {
    sx: 150,
    sy: 0,
    side: 600,
  });
});

test('cropRect follows the pan: dragging right exposes the left of the picture', () => {
  assert.deepEqual(cropRect({ imageWidth: 900, imageHeight: 600, viewport: VIEW, zoom: 1, offsetX: 80, offsetY: 0 }), {
    sx: 0,
    sy: 0,
    side: 600,
  });
});

test('cropRect stays square and inside the source for every zoom and clamped pan', () => {
  const sizes = [
    [900, 600],
    [600, 900],
    [4000, 2500],
    [200, 200],
    [1200, 1200],
  ] as const;

  for (const [width, height] of sizes) {
    for (const zoom of [1, 1.25, 2, 3, MAX_ZOOM]) {
      for (const offsetX of [-9999, -37, 0, 37, 9999]) {
        for (const offsetY of [-9999, -11, 0, 11, 9999]) {
          const geometry = { imageWidth: width, imageHeight: height, viewport: VIEW, zoom, offsetX, offsetY };
          const pan = clampPan(geometry);
          const rect = cropRect({ ...geometry, offsetX: pan.x, offsetY: pan.y });
          assert.ok(rect.side > 0, 'side must be positive');
          assert.ok(rect.sx >= -1e-9 && rect.sy >= -1e-9, `${width}x${height} @${zoom}: top-left inside`);
          assert.ok(rect.sx + rect.side <= width + 1e-6, `${width}x${height} @${zoom}: right edge inside`);
          assert.ok(rect.sy + rect.side <= height + 1e-6, `${width}x${height} @${zoom}: bottom edge inside`);
        }
      }
    }
  }
});

test('outputSide keeps the crop resolution, capped at 1024 and never under 200', () => {
  const at = (imageWidth: number, imageHeight: number, zoom: number) =>
    outputSide({ imageWidth, imageHeight, viewport: VIEW, zoom, offsetX: 0, offsetY: 0 });

  // A 3000 px source at cover zoom: the crop covers the whole side, capped at 1024.
  assert.equal(at(3000, 3000, 1), MAX_CROP_OUTPUT);
  assert.equal(at(2000, 2000, 1), MAX_CROP_OUTPUT);
  // 900x600 at cover: the square crop is 600 source px, kept as is.
  assert.equal(at(900, 600, 1), 600);
  // Zooming in on a 900x600 source leaves only 150 source px, lifted to the 200 px floor.
  assert.equal(at(900, 600, MAX_ZOOM), MIN_CROP_OUTPUT);
  // A 200 px source exactly meets the floor.
  assert.equal(at(200, 200, 1), MIN_CROP_OUTPUT);
  // Always a whole number of pixels.
  assert.equal(outputSide({ imageWidth: 900, imageHeight: 601, viewport: VIEW, zoom: 1.13, offsetX: 0, offsetY: 0 }) % 1, 0);
});
