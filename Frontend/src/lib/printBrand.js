import { FORMA_PALETTE, workspacePalette } from './brandingTheme';

/**
 * Gym styling for anything that gets printed, in two versions staff choose between.
 * Black and white: pure black on white, since a mono printer turns colors and grays
 * into dots. Color: the gym's palette kept quiet (stripes, titles, a faint tint), never
 * to carry meaning. Body text, table lines and QR codes are black in both.
 */
export const INK = '#000000';

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast against white paper, 1 (invisible) to 21. */
const onWhite = (hex) => 1.05 / (luminance(hex) + 0.05);

/** The gym's first color dark enough to stay visible on white paper, in color or gray. */
export function printColor(palette) {
  const { primary, navbar, accent, secondary } = workspacePalette(palette) || FORMA_PALETTE;
  return [primary, navbar, accent, secondary].find((hex) => onWhite(hex) >= 4.5) || INK;
}

/** The gym's own colors, main one first, pale ones included unless they vanish on paper. Decoration in color printouts only. */
export function printPalette(palette) {
  const { primary, secondary, accent } = workspacePalette(palette) || FORMA_PALETTE;
  const visible = [...new Set([primary, secondary, accent])].filter((hex) => onWhite(hex) >= 1.2);
  return visible.length ? visible : [INK];
}

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** The colors one version of a document uses: `text` for titles, `tint` behind labels, `stripes` under the header. */
export function printLook({ color, palette }, inColor) {
  return inColor
    ? { text: color, tint: `color-mix(in srgb, ${palette[0]} 9%, #fff)`, stripes: palette }
    : { text: INK, tint: '#fff', stripes: [INK] };
}

/** Logo and gym name over the palette stripes, for documents printed from their own window. */
export function brandHeaderHtml({ name, logoUrl }, look) {
  const bw = look.stripes.length === 1 && look.stripes[0] === INK;
  return `<header style="margin-bottom:16px"><div style="display:flex;align-items:center;gap:12px;padding-bottom:10px">
${logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="" style="width:48px;height:48px;object-fit:contain${bw ? ';filter:grayscale(1)' : ''}">` : ''}
<strong dir="auto" style="font-size:17px">${escapeHtml(name)}</strong></div>
<div style="display:flex;height:${bw ? 2 : 5}px;-webkit-print-color-adjust:exact;print-color-adjust:exact">${look.stripes.map((hex, i) => `<i style="flex:${i === 0 ? 6 : 1};background:${escapeHtml(hex)}"></i>`).join('')}</div></header>`;
}

/** Print the current page's .print-root (index.css), in the chosen version. */
export function printPage(inColor) {
  document.documentElement.dataset.print = inColor ? 'color' : 'bw';
  window.print();
}

/**
 * Open a document in its own window and print it once its images are in.
 * Runs from here, not a script in the page: the site's CSP blocks inline scripts.
 */
export async function printHtml(html, windowFeatures) {
  const win = window.open('', '_blank', windowFeatures);
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  const images = [...win.document.images].map((img) => img.decode().catch(() => img.remove()));
  await Promise.race([Promise.all(images), new Promise((resolve) => { setTimeout(resolve, 4000); })]);
  if (!win.closed) win.print();
  return true;
}
