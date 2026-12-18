/**
 * Shrinks a picked picture in the browser before it is uploaded, so big phone photos go up fast. The server still
 * re-encodes every picture (Backend/src/utils/prepareUpload.js); this only saves upload time and data.
 * PDFs, SVG, GIF and anything the browser can't read are sent as they are.
 */
import { validateFile, UPLOAD_INTAKE_MB, PHOTO_EXTENSIONS, DOCUMENT_EXTENSIONS } from './validation.js';

/** Faces, exercise pictures, the gym logo. */
export const PHOTO_EDGE = 1600;
/** IDs and InBody printouts: small print must stay readable (the app uses 2400×3200 too). */
export const DOCUMENT_EDGE = 2400;

const SMALL_ENOUGH = 400 * 1024;
const SHRINKABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** JPEG stays JPEG; PNG / WebP become WebP so transparent logos stay transparent. */
export function outputFor(file) {
  return file.type === 'image/jpeg' ? { type: 'image/jpeg', ext: '.jpg' } : { type: 'image/webp', ext: '.webp' };
}

/** The same name with the new extension: the server's type check looks at it. */
export function renamed(name, ext) {
  const base = String(name || 'image').replace(/\.[^./\\]*$/, '');
  return `${base || 'image'}${ext}`;
}

/** Long side at most maxEdge, never larger than the original. */
export function fitSize(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

async function canvasEncode(file, maxEdge, type, quality) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = fitSize(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (type === 'image/jpeg') {
      // JPEG has no transparency: paint white first instead of black.
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  } finally {
    bitmap.close?.();
  }
}

/**
 * @param {File} file
 * @param {{ maxEdge?: number, quality?: number, encode?: Function }} [options] encode is for tests
 * @returns {Promise<File>} a smaller copy, or the original file
 */
export async function shrinkImage(file, { maxEdge = PHOTO_EDGE, quality = 0.82, encode = canvasEncode } = {}) {
  if (!file || !SHRINKABLE.has(file.type) || file.size <= SMALL_ENOUGH) return file;
  const out = outputFor(file);
  try {
    const blob = await encode(file, maxEdge, out.type, quality);
    // Some browsers fall back to PNG when they can't write WebP; keep the original then.
    if (!blob || blob.type !== out.type || blob.size >= file.size) return file;
    return new File([blob], renamed(file.name, out.ext), { type: out.type, lastModified: Date.now() });
  } catch {
    return file;
  }
}

const KINDS = {
  photo: { extensions: PHOTO_EXTENSIONS, edge: PHOTO_EDGE },
  document: { extensions: DOCUMENT_EXTENSIONS, edge: DOCUMENT_EDGE },
  // InBody printouts are read by OCR from the bytes as uploaded; recompressing loses small print
  // (Backend/src/middleware/inbodyPrintoutUpload.js), so they are checked but never shrunk.
  printout: { extensions: DOCUMENT_EXTENSIONS, edge: null },
};

/**
 * The one step every picker runs: refuse a wrong or too-big file before anything is sent, then shrink pictures.
 * @param {'photo'|'document'|'printout'} kind
 * @returns {Promise<{ file?: File, error?: string }>}
 */
export async function readyForUpload(file, kind = 'photo') {
  const rule = KINDS[kind] || KINDS.photo;
  const check = validateFile(file, { maxSizeMB: UPLOAD_INTAKE_MB, allowedExtensions: rule.extensions });
  if (!check.valid) return { error: check.error };
  return { file: rule.edge ? await shrinkImage(file, { maxEdge: rule.edge }) : file };
}
