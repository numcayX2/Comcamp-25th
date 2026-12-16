/**
 * Mosaic intro (style K) — the home-page curtain.
 *
 * The real logo (server-rendered in `#hero-title`) is laid in square tiles on a
 * dark curtain: tiles land in a diagonal wave in brand colours and settle to warm
 * white, shrink away into the crisp vector, then the whole curtain breaks into
 * tiles that flip shut from the screen edges inward. The real hero SVG sits
 * underneath the whole time, so the ink logo simply shows through the holes —
 * nothing is swapped at the end.
 *
 * Plain rAF + canvas, no libraries. Timings and colours are the ones the owner
 * approved in the demo (`plans/intro-demo/style-K.js`); do not tune without them.
 */
import { LOGO } from '../../lib/logo-glyphs';

const VEIL_COLOR = '#0B0F19';
const WARM = '#F5F4EF';
/** Brand colours, then two warm entries so most tiles settle quietly. */
const PALETTE = ['#03B800', '#5C96FF', WARM, WARM];

const IN_MS = 230;
const RES_MS = 260;
const FLIP_MS = 380;
const EXIT_MS = 1720;
const SETTLE_MS = 260;
/** Background tiles flip from the edges inward; 1 − d/dMax spreads this over 640 ms. */
const BG_SPREAD_MS = 640;
const BG_DELAY_JITTER_MS = 90;
const BG_SPREAD_Y = 1.6;
const TOTAL_MS = EXIT_MS + BG_SPREAD_MS + BG_DELAY_JITTER_MS + FLIP_MS + 40;

const TILE_DIVISOR = 64;
const TILE_MIN = 7;
const TILE_MAX = 16;
const COVERAGE_MIN = 0.12;
const SEED = 41;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const outCubic = (k: number) => 1 - Math.pow(1 - k, 3);
const inOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

/** Seeded 16807 LCG: the same tile layout and colours on every run. */
function rng(seed: number): () => number {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function rgb(hex: string): number[] {
  const parts = hex.trim().replace('#', '').match(/[0-9a-f]{2}/gi) ?? ['00', '00', '00'];
  return parts.map((part) => parseInt(part, 16));
}

const RGB_CACHE = new Map<string, number[]>();
function cachedRgb(hex: string): number[] {
  let value = RGB_CACHE.get(hex);
  if (!value) {
    value = rgb(hex);
    RGB_CACHE.set(hex, value);
  }
  return value;
}

function lerpHex(from: string, to: string, t: number): string {
  const a = cachedRgb(from);
  const b = cachedRgb(to);
  return `rgb(${a.map((x, i) => Math.round(mix(x, b[i], t))).join(',')})`;
}

interface LogoTile {
  x: number;
  y: number;
  cov: number;
  col: string;
  inAt: number;
  outAt: number;
}

interface BgTile {
  x: number;
  y: number;
  delay: number;
}

/** Hide the curtain and hand the page back. Safe to call twice. */
function releaseVeil(veil: HTMLElement): void {
  veil.classList.add('is-done');
  veil.hidden = true;
  document.body.style.overflow = '';
}

export function startMosaicIntro(): void {
  const veil = document.getElementById('veil');
  if (!veil || veil.hidden || veil.dataset.introMounted === '1') return;

  const docEl = document.documentElement;
  const reduceMQ = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  if (docEl.classList.contains('veil-skip') || reduceMQ?.matches) {
    releaseVeil(veil);
    return;
  }

  const mark = document.querySelector<SVGSVGElement>('#hero-title .hero__mark');
  const rect = mark?.getBoundingClientRect() ?? null;
  const W = Math.round(docEl.clientWidth || window.innerWidth);
  const H = Math.round(docEl.clientHeight || window.innerHeight);
  if (!rect || rect.width < 8 || rect.height < 8 || W < 8 || H < 8) {
    releaseVeil(veil);
    return;
  }

  veil.dataset.introMounted = '1';
  // The CSS failsafe only exists for "this script never ran"; once it runs, a slow
  // device must be allowed to finish at its own pace.
  veil.style.animation = 'none';

  const ac = new AbortController();
  const signal = ac.signal;
  let raf = 0;
  let canvas: HTMLCanvasElement | null = null;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    ac.abort();
    canvas?.remove();
    canvas = null;
    releaseVeil(veil);
  };

  try {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas = document.createElement('canvas');
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none`;
    const g = canvas.getContext('2d');
    if (!g) {
      finish();
      return;
    }

    // One Path2D for the whole mark, in logo units.
    const logo = new Path2D();
    for (const glyph of LOGO.glyphs) logo.addPath(new Path2D(glyph.d));

    // Replicate the hero SVG's box exactly: `preserveAspectRatio="xMinYMid meet"`.
    const sc = Math.min(rect.width / LOGO.w, rect.height / LOGO.h);
    const ox = rect.left;
    const oy = rect.top + (rect.height - LOGO.h * sc) / 2;
    const fillLogo = (context: CanvasRenderingContext2D, color: string) => {
      context.save();
      context.translate(ox, oy);
      context.scale(sc, sc);
      context.fillStyle = color;
      context.fill(logo, 'evenodd');
      context.restore();
    };

    // Tile grid aligned to the viewport; tile size follows the logo size.
    const T = clamp(Math.round(rect.width / TILE_DIVISOR), TILE_MIN, TILE_MAX);
    const cols = Math.ceil(W / T);
    const rows = Math.ceil(H / T);

    // Coverage of each tile by the logo (1× raster, read once).
    const off = document.createElement('canvas');
    off.width = cols * T;
    off.height = rows * T;
    const offCtx = off.getContext('2d', { willReadFrequently: true });
    if (!offCtx) {
      finish();
      return;
    }
    fillLogo(offCtx, '#000');
    const px = offCtx.getImageData(0, 0, off.width, off.height).data;
    off.width = 0;
    off.height = 0;

    const random = rng(SEED);
    const logoTiles: LogoTile[] = [];
    const bgTiles: BgTile[] = [];
    const centreX = rect.left + rect.width / 2;
    const centreY = rect.top + rect.height / 2;
    const dMax = Math.hypot(Math.max(centreX, W - centreX), Math.max(centreY, H - centreY));
    const sampleStep = 2;
    const samplesPerTile = Math.ceil(T / sampleStep) ** 2;

    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        const x = tx * T;
        const y = ty * T;
        // Background tile: flips away from the edges toward the logo.
        const d = Math.hypot(x + T / 2 - centreX, (y + T / 2 - centreY) * BG_SPREAD_Y);
        bgTiles.push({
          x,
          y,
          delay: (1 - clamp(d / dMax, 0, 1)) * BG_SPREAD_MS + random() * BG_DELAY_JITTER_MS,
        });

        if (x + T < rect.left - T || x > rect.right + T || y + T < rect.top - T || y > rect.bottom + T) continue;

        let alpha = 0;
        for (let yy = y; yy < y + T; yy += sampleStep) {
          for (let xx = x; xx < x + T; xx += sampleStep) {
            alpha += px[(yy * cols * T + xx) * 4 + 3];
          }
        }
        const cov = alpha / (255 * samplesPerTile);
        if (cov < COVERAGE_MIN) continue;

        const u = (x + T / 2 - rect.left) / rect.width; // 0..1 across the mark
        logoTiles.push({
          x,
          y,
          cov,
          col: PALETTE[Math.floor(random() * PALETTE.length)],
          inAt: 60 + u * 620 + ((y - rect.top) / rect.height) * 140 + random() * 120,
          outAt: 1050 + u * 380 + random() * 110,
        });
      }
    }

    const render = (t: number) => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      if (t < EXIT_MS) {
        // Curtain is one plain sheet while the mark is built.
        g.fillStyle = VEIL_COLOR;
        g.fillRect(0, 0, W, H);

        // Resolved area: crisp vector, clipped to tiles that have started resolving.
        const done = new Path2D();
        let any = false;
        for (const tile of logoTiles) {
          if (t > tile.outAt) {
            done.rect(tile.x, tile.y, T, T);
            any = true;
          }
        }
        if (any) {
          g.save();
          g.clip(done);
          fillLogo(g, WARM);
          g.restore();
        }

        // Mosaic tiles on top: land (scale up, brand colour → warm), then shrink into the vector.
        for (const tile of logoTiles) {
          const pIn = clamp((t - tile.inAt) / IN_MS, 0, 1);
          if (pIn <= 0) continue;
          const pOut = clamp((t - tile.outAt) / RES_MS, 0, 1);
          if (pOut >= 1) continue;
          const size = (T - 1) * outCubic(pIn) * (1 - inOutCubic(pOut));
          if (size < 0.4) continue;
          g.globalAlpha = mix(0.35, 1, tile.cov);
          g.fillStyle = lerpHex(tile.col, WARM, clamp((t - tile.inAt - IN_MS) / SETTLE_MS, 0, 1));
          g.fillRect(tile.x + (T - size) / 2, tile.y + (T - size) / 2, size, size);
        }
        g.globalAlpha = 1;
        return;
      }

      // Exit: the real page (ink logo included) shows through the holes; the curtain
      // breaks into tiles that flip shut, and the warm mark is redrawn only inside
      // the tiles that are still there.
      const e = t - EXIT_MS;
      const left = new Path2D();
      g.fillStyle = VEIL_COLOR;
      for (const tile of bgTiles) {
        const p = clamp((e - tile.delay) / FLIP_MS, 0, 1);
        if (p >= 1) continue;
        const h = T * Math.cos((inOutCubic(p) * Math.PI) / 2);
        if (h < 0.3) continue;
        const y = tile.y + (T - h) / 2;
        g.fillRect(tile.x, y, T + 0.5, h + 0.5);
        left.rect(tile.x, y, T + 0.5, h + 0.5);
      }
      g.save();
      g.clip(left);
      fillLogo(g, WARM);
      g.restore();
    };

    // Draw the opaque curtain before the veil's own background goes transparent,
    // so there is never a frame of the live page peeking through.
    render(0);
    veil.appendChild(canvas);
    veil.style.background = 'transparent';
    document.body.style.overflow = 'hidden';

    // Any interaction, a viewport change, or leaving the page ends the intro at once.
    const skip = { passive: true, signal };
    window.addEventListener('pointerdown', finish, skip);
    window.addEventListener('keydown', finish, skip);
    window.addEventListener('touchstart', finish, skip);
    window.addEventListener('resize', finish, skip);
    window.addEventListener('orientationchange', finish, skip);
    window.addEventListener('pagehide', finish, skip);
    document.addEventListener('astro:before-swap', finish, { signal });

    let t0 = 0;
    const frame = (now: number) => {
      raf = 0;
      if (finished) return;
      if (!t0) t0 = now;
      const t = Math.min(TOTAL_MS, now - t0);
      render(t);
      if (t >= TOTAL_MS) {
        finish();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  } catch (error) {
    console.warn('[intro] mosaic curtain failed:', error);
    finish();
  }
}
