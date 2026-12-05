/**
 * Crop maths for the optional sponsor profile picture (PLAN §8 P2). Pure numbers only — no DOM and
 * no canvas — so the geometry can be unit-tested with `node --test` and re-used by
 * SponsorPhotoCropper to draw the same crop the preview shows.
 *
 * Coordinates: the square viewport is `viewport` CSS px a side. `offsetX`/`offsetY` pan the image
 * inside it (positive = image moves right/down, what a pointer drag to the right produces). The
 * image is always scaled by `coverScale * zoom`, and the pan is clamped so no empty edge can show.
 * The crop is a square of source pixels; `outputSide` is what the canvas is drawn at.
 */

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** The server accepts 200-2048 px a side; the cropper never exports more than 1024. */
export const MIN_CROP_OUTPUT = 200;
export const MAX_CROP_OUTPUT = 1024;

export interface CropGeometry {
  imageWidth: number;
  imageHeight: number;
  /** Side of the square preview/crop area, CSS px. */
  viewport: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}

/** Source px per viewport px at zoom 1: whichever side is tighter decides ("cover"). */
export function coverScale(imageWidth: number, imageHeight: number, viewport: number): number {
  const short = Math.min(imageWidth, imageHeight);
  return short > 0 ? viewport / short : 0;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Image size in CSS px after cover scale and zoom. */
export function displaySize(g: CropGeometry): { width: number; height: number } {
  const scale = coverScale(g.imageWidth, g.imageHeight, g.viewport) * clampZoom(g.zoom);
  return { width: g.imageWidth * scale, height: g.imageHeight * scale };
}

/** Largest pan (CSS px) that still keeps the image covering the square, per axis. */
function panLimit(displayed: number, viewport: number): number {
  return Math.max(0, (displayed - viewport) / 2);
}

/** The pan that can actually be applied: beyond this the image would leave a gap. */
export function clampPan(g: CropGeometry): { x: number; y: number } {
  const { width, height } = displaySize(g);
  const limitX = panLimit(width, g.viewport);
  const limitY = panLimit(height, g.viewport);
  const x = Math.min(limitX, Math.max(-limitX, Number.isFinite(g.offsetX) ? g.offsetX : 0));
  const y = Math.min(limitY, Math.max(-limitY, Number.isFinite(g.offsetY) ? g.offsetY : 0));
  // Normalise -0 so the values compare cleanly.
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
}

/**
 * The square of the source image that the cropper shows, for a pan already passed through
 * clampPan. `sx`/`sy` are source px and `side` is the source px per crop side.
 */
export function cropRect(g: CropGeometry): { sx: number; sy: number; side: number } {
  const scale = coverScale(g.imageWidth, g.imageHeight, g.viewport) * clampZoom(g.zoom);
  if (scale <= 0) return { sx: 0, sy: 0, side: 0 };
  const { width } = displaySize(g);
  const side = g.viewport / scale;
  // Image left edge in viewport coords; 0 is the viewport's left edge.
  const imageLeft = (g.viewport - width) / 2 + g.offsetX;
  const imageTop = (g.viewport - displaySize(g).height) / 2 + g.offsetY;
  return {
    sx: (0 - imageLeft) / scale,
    sy: (0 - imageTop) / scale,
    side,
  };
}

/** Export side: the crop's source resolution, capped at 1024, never below 200, whole px. */
export function outputSide(g: CropGeometry): number {
  const side = cropRect(g).side;
  if (!(side > 0)) return MIN_CROP_OUTPUT;
  return Math.min(MAX_CROP_OUTPUT, Math.max(MIN_CROP_OUTPUT, Math.round(side)));
}
