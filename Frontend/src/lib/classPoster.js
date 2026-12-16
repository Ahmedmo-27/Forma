import { INK } from './printBrand';

// A4 at 300 dpi.
const PAGE_W = 2480;
const PAGE_H = 3508;
const CENTER = PAGE_W / 2;
const FRAME = { left: 150, top: 340, right: PAGE_W - 150, bottom: PAGE_H - 170 };
const CONTENT = 1760;
const QR_SIZE = 1560;
const QR_TOP = 1300;
const FONT = "'Inter', 'IBM Plex Sans Arabic', system-ui, sans-serif";

/** A one-page A4 PDF holding a JPEG edge to edge. */
export function jpegToPdf(jpeg, width, height) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (...parts) => {
    offsets.push(length);
    push(`${offsets.length} 0 obj\n`);
    parts.forEach(push);
    push('\nendobj\n');
  };
  const content = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';

  push('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  object(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
    jpeg,
    '\nendstream',
  );
  object(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = length;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  offsets.forEach((offset) => push(`${String(offset).padStart(10, '0')} 00000 n \n`));
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);

  const pdf = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    pdf.set(chunk, at);
    at += chunk.length;
  }
  return pdf;
}

/** The logo, or null when the gym has none or it can't be loaded. */
function loadLogo(url) {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    // The API is on another origin in production; without CORS the canvas can't be exported.
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** One line, shrunk until it fits, then cut with an ellipsis. */
function fitText(ctx, value, x, y, { weight, size, min = size / 2, maxWidth }) {
  let text = String(value);
  let px = size;
  const setFont = () => { ctx.font = `${weight} ${px}px ${FONT}`; };
  setFont();
  while (px > min && ctx.measureText(text).width > maxWidth) { px -= 4; setFont(); }
  if (ctx.measureText(text).width > maxWidth) {
    while (text.length > 1 && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
    text = `${text.trimEnd()}…`;
  }
  ctx.fillText(text, x, y);
}

/** Break a title over two lines when it is too long for one, shrinking both alike until they fit. */
function layoutTitle(ctx, title, maxWidth) {
  for (let size = 180; ; size -= 6) {
    ctx.font = `900 ${size}px ${FONT}`;
    const words = title.trim().split(/\s+/);
    let first = words.shift();
    while (words.length && ctx.measureText(`${first} ${words[0]}`).width <= maxWidth) first += ` ${words.shift()}`;
    const lines = [first, words.join(' ')].filter(Boolean);
    if (size <= 100 || lines.every((line) => ctx.measureText(line).width <= maxWidth)) return { size, lines };
  }
}

/**
 * The class QR, black on white. `markers` colors the three corner squares (a dark color only).
 * No quiet zone is drawn, so place it on white with space around it.
 */
export async function classQrCanvas(url, size, markers = INK) {
  const { default: QRCode } = await import('qrcode');
  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const count = modules.size;
  const cell = Math.max(1, Math.floor(size / count));
  const canvas = document.createElement('canvas');
  canvas.width = cell * count;
  canvas.height = cell * count;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      const corner = (row < 7 && (col < 7 || col >= count - 7)) || (row >= count - 7 && col < 7);
      ctx.fillStyle = corner ? markers : INK;
      if (modules.get(row, col)) ctx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
  return canvas;
}

/**
 * The printable class poster as a PDF Blob: one thin frame, opened at the top by the
 * gym's logo, with everything centered inside it.
 * `color`: the gym's palette on the frame, class name, QR corners and a faint tint outside.
 * Otherwise pure black on white for a black-and-white printer, logo in gray.
 */
export async function buildClassPoster({ url, brand, color = false, className, headline, hint, dir }) {
  const sample = [className, headline, hint, brand.name].join(' ');
  const [logo, qr] = await Promise.all([
    loadLogo(brand.logoUrl),
    classQrCanvas(url, QR_SIZE, color ? brand.color : INK),
    // Canvas doesn't wait for web fonts; a failed one falls back to the system font.
    ...[900, 700, 500].map((w) => document.fonts.load(`${w} 40px ${FONT}`, sample).catch(() => {})),
  ]);
  const palette = color ? brand.palette : [INK];
  const titleColor = color ? brand.color : INK;

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');
  ctx.direction = dir;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  if (color) {
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = palette[0];
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(FRAME.left, FRAME.top, FRAME.right - FRAME.left, FRAME.bottom - FRAME.top);
  }

  // The logo (or the gym's name when there is none) sits in the frame's top line.
  let opening;
  ctx.fillStyle = INK;
  if (logo) {
    // An SVG without a size reports 0.
    const scale = Math.min(300 / (logo.naturalHeight || 1), 900 / (logo.naturalWidth || 1));
    const w = (logo.naturalWidth || 1) * scale;
    const h = (logo.naturalHeight || 1) * scale;
    ctx.drawImage(logo, CENTER - w / 2, FRAME.top - h / 2, w, h);
    if (!color) {
      // Drops the logo's color; everything else here is already black and white.
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
      ctx.globalCompositeOperation = 'source-over';
    }
    opening = w;
    fitText(ctx, brand.name, CENTER, 600, { weight: 700, size: 68, maxWidth: CONTENT });
  } else {
    fitText(ctx, brand.name, CENTER, FRAME.top + 34, { weight: 700, size: 96, maxWidth: 1500 });
    opening = Math.min(ctx.measureText(brand.name).width, 1500);
  }

  ctx.strokeStyle = palette[0];
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(CENTER - opening / 2 - 80, FRAME.top);
  ctx.lineTo(FRAME.left, FRAME.top);
  ctx.lineTo(FRAME.left, FRAME.bottom);
  ctx.lineTo(FRAME.right, FRAME.bottom);
  ctx.lineTo(FRAME.right, FRAME.top);
  ctx.lineTo(CENTER + opening / 2 + 80, FRAME.top);
  ctx.stroke();

  // Class name, centered in the space above the QR, with the palette as a short underline.
  ctx.fillStyle = titleColor;
  const { size, lines } = layoutTitle(ctx, className, CONTENT);
  const firstLine = 930 - ((lines.length - 1) * size * 1.12) / 2 + size * 0.36;
  lines.forEach((line, i) => {
    fitText(ctx, line, CENTER, firstLine + i * size * 1.12, { weight: 900, size, maxWidth: CONTENT });
  });
  const bar = 270 / palette.length;
  palette.forEach((hex, i) => {
    ctx.fillStyle = hex;
    ctx.fillRect(CENTER - 135 + i * bar, 1168, bar, 12);
  });

  ctx.drawImage(qr, CENTER - qr.width / 2, QR_TOP);

  ctx.fillStyle = INK;
  fitText(ctx, headline, CENTER, 3060, { weight: 900, size: 116, maxWidth: CONTENT });
  fitText(ctx, hint, CENTER, 3165, { weight: 500, size: 56, maxWidth: CONTENT });

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('Poster image failed');
  const pdf = jpegToPdf(new Uint8Array(await blob.arrayBuffer()), PAGE_W, PAGE_H);
  return new Blob([pdf], { type: 'application/pdf' });
}
