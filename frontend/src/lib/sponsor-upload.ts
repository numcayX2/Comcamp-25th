/**
 * Client-side check for the filled sponsor donation form on /sponsor (POST
 * /api/sponsor-inquiries/upload). Mirrors the backend allow-list: PDF, JPG, PNG or WebP up to
 * 8 MB, images at most 10000 px a side. A phone photo of the form that is large, or in a format
 * the server refuses (iPhone HEIC from the Files app), is re-encoded in the browser to WebP/JPEG
 * with a 2400 px long edge: about 200 dpi on A4, so handwriting stays legible. PDFs are sent as
 * they are. The server re-validates everything; nothing here touches storage.
 */
import { SPONSOR_FILE_MAX_BYTES, SPONSOR_SLIP_MAX_BYTES } from './api';
import { decodeImage, shrinkImage, type EncodedCanvas } from './slip-upload';

/** `accept` for the file input. Listing image types explicitly makes iOS hand over JPEG, not HEIC. */
export const SPONSOR_FORM_ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif';

const SERVER_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Some in-app browsers hand over a photo with an empty `type`; the extension still tells us which decoder to try. */
const IMAGE_TYPES_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
};
const MAX_IMAGE_PX = 10000;
/** Images above this size are shrunk even when the server would accept them: faster on 4G. */
const OPTIMIZE_ABOVE_BYTES = 3 * 1024 * 1024;
const OPTIMIZE_MAX_EDGE = 2400;

export type SponsorFormCheck = { ok: true; file: File; resized: boolean } | { ok: false; message: string };

const WRONG_TYPE = 'กรุณาเลือกไฟล์ PDF หรือรูปภาพ (JPG, PNG, WebP)';
const UNREADABLE = 'เปิดไฟล์รูปนี้ไม่ได้ กรุณาถ่ายรูปแบบฟอร์มใหม่ หรือเลือกไฟล์ PDF';
const PDF_TOO_BIG = 'ไฟล์ PDF ใหญ่เกิน 8 MB กรุณาถ่ายรูปแบบฟอร์มแทน หรือสแกนให้ไฟล์เล็กลง';
const IMAGE_TOO_BIG = 'รูปนี้ใหญ่เกินไปแม้ย่อแล้ว กรุณาถ่ายรูปแบบฟอร์มใหม่';

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || (file.type === '' && /\.pdf$/i.test(file.name));
}

function uploadType(file: File): string {
  if (file.type) return file.type;
  const ext = /\.([A-Za-z0-9]+)$/.exec(file.name)?.[1].toLowerCase() ?? '';
  return IMAGE_TYPES_BY_EXT[ext] ?? '';
}

/** Validates the chosen form file and shrinks a heavy or non-web image before upload. */
export async function prepareSponsorFormFile(file: File): Promise<SponsorFormCheck> {
  if (file.size === 0) return { ok: false, message: 'ไฟล์นี้ว่างเปล่า กรุณาเลือกไฟล์ใหม่' };

  if (isPdf(file)) {
    if (file.size > SPONSOR_FILE_MAX_BYTES) return { ok: false, message: PDF_TOO_BIG };
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...head) !== '%PDF-') return { ok: false, message: 'ไฟล์ PDF นี้เปิดไม่ได้ กรุณาเลือกไฟล์ใหม่' };
    return { ok: true, file, resized: false };
  }
  const mime = uploadType(file);
  // Any other photo format the browser can decode (e.g. `image/jpg` from some Android browsers, BMP)
  // is re-encoded below; GIF and SVG are never a photo or scan of the form.
  if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml') return { ok: false, message: WRONG_TYPE };

  const img = await decodeImage(file);
  if (!img) return { ok: false, message: SERVER_IMAGE_TYPES.includes(mime) ? UNREADABLE : WRONG_TYPE };
  try {
    const sendable =
      SERVER_IMAGE_TYPES.includes(mime) &&
      file.size <= SPONSOR_FILE_MAX_BYTES &&
      img.width <= MAX_IMAGE_PX &&
      img.height <= MAX_IMAGE_PX;
    if (sendable && file.size <= OPTIMIZE_ABOVE_BYTES && Math.max(img.width, img.height) <= OPTIMIZE_MAX_EDGE * 2) {
      return { ok: true, file, resized: false };
    }

    let encoded: EncodedCanvas | null = null;
    for (const [edge, q] of [[OPTIMIZE_MAX_EDGE, 0.85], [2000, 0.8], [1600, 0.76]] as const) {
      encoded = await shrinkImage(img, edge, q);
      if (encoded && encoded.blob.size <= SPONSOR_FILE_MAX_BYTES) break;
    }
    if (!encoded) return sendable ? { ok: true, file, resized: false } : { ok: false, message: UNREADABLE };
    if (encoded.blob.size > SPONSOR_FILE_MAX_BYTES) {
      return sendable ? { ok: true, file, resized: false } : { ok: false, message: IMAGE_TOO_BIG };
    }
    if (sendable && encoded.blob.size >= file.size) return { ok: true, file, resized: false };

    const base = file.name.replace(/\.[^.]+$/, '') || 'sponsor-form';
    const out = new File([encoded.blob], `${base}.${encoded.ext}`, { type: encoded.mime, lastModified: Date.now() });
    return { ok: true, file: out, resized: true };
  } finally {
    img.close();
  }
}

export type SponsorSlipCheck = { ok: true; file: File } | { ok: false; message: string };

/** `accept` for the transfer slip input: images only (HEIC is re-encoded in the browser). */
export const SPONSOR_SLIP_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

const SLIP_WRONG_TYPE = 'กรุณาเลือกรูปสลิปโอนเงิน (JPG, PNG หรือ WebP) ไม่รับไฟล์ PDF';
const SLIP_UNREADABLE = 'เปิดรูปสลิปนี้ไม่ได้ กรุณาบันทึกสลิปจากแอปธนาคารใหม่ แล้วเลือกอีกครั้ง';
const SLIP_TOO_BIG = 'รูปสลิปใหญ่เกิน 1.5 MB แม้ย่อแล้ว กรุณาบันทึกสลิปจากแอปธนาคารใหม่';

/**
 * Validates the transfer slip for a money inquiry (server cap 1.5 MB, JPG/PNG/WebP, no PDF).
 * Small JPG/WebP slips are sent as they are; PNG screenshots, HEIC photos and anything large are
 * re-encoded through the applicant slip pipeline (<= 1600 px WebP/JPEG), which keeps bank text crisp.
 */
export async function prepareSponsorSlipFile(file: File): Promise<SponsorSlipCheck> {
  if (file.size === 0) return { ok: false, message: 'ไฟล์นี้ว่างเปล่า กรุณาเลือกไฟล์ใหม่' };
  if (isPdf(file)) return { ok: false, message: SLIP_WRONG_TYPE };
  const mime = uploadType(file);
  if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml') return { ok: false, message: SLIP_WRONG_TYPE };

  const img = await decodeImage(file);
  if (!img) return { ok: false, message: SERVER_IMAGE_TYPES.includes(mime) ? SLIP_UNREADABLE : SLIP_WRONG_TYPE };
  try {
    const sendable =
      SERVER_IMAGE_TYPES.includes(mime) &&
      mime !== 'image/png' &&
      file.size <= SLIP_OPTIMIZE_ABOVE_BYTES &&
      Math.max(img.width, img.height) <= SLIP_MAX_EDGE;
    if (sendable) return { ok: true, file };

    let encoded: EncodedCanvas | null = null;
    for (const [edge, q] of [[SLIP_MAX_EDGE, 0.82], [1280, 0.76], [1024, 0.7]] as const) {
      encoded = await shrinkImage(img, edge, q);
      if (encoded && encoded.blob.size <= SPONSOR_SLIP_MAX_BYTES) break;
    }
    const keepOriginal =
      SERVER_IMAGE_TYPES.includes(mime) && file.size <= SPONSOR_SLIP_MAX_BYTES && img.width <= MAX_IMAGE_PX && img.height <= MAX_IMAGE_PX;
    if (!encoded) return keepOriginal ? { ok: true, file } : { ok: false, message: SLIP_UNREADABLE };
    if (encoded.blob.size > SPONSOR_SLIP_MAX_BYTES) return keepOriginal ? { ok: true, file } : { ok: false, message: SLIP_TOO_BIG };
    if (keepOriginal && encoded.blob.size >= file.size) return { ok: true, file };

    const base = file.name.replace(/\.[^.]+$/, '') || 'slip';
    return { ok: true, file: new File([encoded.blob], `${base}.${encoded.ext}`, { type: encoded.mime, lastModified: Date.now() }) };
  } finally {
    img.close();
  }
}

const SLIP_MAX_EDGE = 1600;
const SLIP_OPTIMIZE_ABOVE_BYTES = 300 * 1024;

export type SponsorPhotoCheck =
  | { ok: true; file: File; width: number; height: number }
  | { ok: false; message: string };

/** `accept` for the profile picture input: images only; HEIC is re-encoded in the browser. */
export const SPONSOR_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

/** The server's minimum side (MinSponsorPhotoSide): a smaller source cannot fill a 200 px crop. */
export const SPONSOR_PHOTO_MIN_SIDE = 200;

const PHOTO_WRONG_TYPE = 'กรุณาเลือกรูปโปรไฟล์หรือโลโก้ (JPG หรือ PNG) ไม่รับไฟล์นี้';
const PHOTO_HEIC = 'เปิดรูป HEIC ของ iPhone ในเบราว์เซอร์นี้ไม่ได้ กรุณาเลือกรูปเป็น JPG หรือ PNG';
const PHOTO_TOO_SMALL = 'รูปเล็กเกินไป กรุณาใช้รูปที่ด้านกว้างและด้านสูงอย่างน้อย 200 พิกเซล';
const PHOTO_UNREADABLE = 'เปิดรูปนี้ไม่ได้ กรุณาเลือกรูปอื่น (JPG หรือ PNG)';

/**
 * Decodes the chosen profile picture before the crop dialog opens (the dialog only needs a
 * CanvasImageSource and its natural size). HEIC that the browser cannot decode falls through to
 * the generic "use a JPG/PNG" message. Anything under 200 px a side is refused here, because the
 * server requires a 200 px square and the crop could not reach it.
 */
export async function prepareSponsorPhotoFile(file: File): Promise<SponsorPhotoCheck> {
  if (file.size === 0) return { ok: false, message: 'ไฟล์นี้ว่างเปล่า กรุณาเลือกรูปใหม่' };
  const mime = uploadType(file);
  if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml') {
    return { ok: false, message: PHOTO_WRONG_TYPE };
  }
  const img = await decodeImage(file);
  if (!img) {
    return { ok: false, message: mime === 'image/heic' || mime === 'image/heif' ? PHOTO_HEIC : PHOTO_UNREADABLE };
  }
  const { width, height } = img;
  img.close();
  if (Math.min(width, height) < SPONSOR_PHOTO_MIN_SIDE) return { ok: false, message: PHOTO_TOO_SMALL };
  return { ok: true, file, width, height };
}

/** Source rectangle (see lib/sponsor-photo-crop cropRect) drawn into a square canvas as WebP/JPEG. */
export interface SquareCropInput {
  source: CanvasImageSource;
  rect: { sx: number; sy: number; side: number };
  side: number;
}

const PHOTO_MAX_BYTES = 1536 * 1024;

/**
 * Draws the crop into a square canvas of `side` px and encodes it as WebP (JPEG when WebP is not
 * available), stepping the quality down until the file fits the server's 1.5 MB cap. Transparent
 * PNG areas are filled white first, because JPEG has no alpha and a logo would otherwise go black.
 */
export async function cropToSquare(input: SquareCropInput): Promise<File | null> {
  const canvas = document.createElement('canvas');
  canvas.width = input.side;
  canvas.height = input.side;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, input.side, input.side);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(input.source, input.rect.sx, input.rect.sy, input.rect.side, input.rect.side, 0, 0, input.side, input.side);

  for (const quality of [0.86, 0.74, 0.62]) {
    const encoded = await encodeCanvasOptimalSquare(canvas, quality);
    if (encoded && encoded.blob.size <= PHOTO_MAX_BYTES) {
      return new File([encoded.blob], `sponsor-photo.${encoded.ext}`, { type: encoded.mime, lastModified: Date.now() });
    }
  }
  return null;
}

function encodeCanvasOptimalSquare(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<EncodedCanvas | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (webp) => {
        // Older WebKit answers a WebP request with PNG; fall back to JPEG so the server still takes it.
        if (webp && webp.type === 'image/webp') {
          resolve({ blob: webp, ext: 'webp', mime: 'image/webp' });
          return;
        }
        canvas.toBlob(
          (jpeg) => {
            if (!jpeg || (jpeg.type && jpeg.type !== 'image/jpeg')) resolve(null);
            else resolve({ blob: jpeg, ext: 'jpg', mime: 'image/jpeg' });
          },
          'image/jpeg',
          Math.min(0.9, quality + 0.03),
        );
      },
      'image/webp',
      quality,
    );
  });
}
