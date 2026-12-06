/**
 * Gym branding palette → CSS variables. Shared by the staff workspace
 * (TenantContext, applied on :root) and the member portal (applied on the
 * page's own root element so it cannot fight the staff provider).
 */
import { normalizeHexColor } from './validation';

export const FORMA_PALETTE = {
  navbar: '#142843',
  primary: '#142843',
  secondary: '#1E3A5F',
  accent: '#1E3A5F',
  background: '#FCF3E2',
  text: '#142843',
  icon: '#142843',
};

const LEAP_STARTER = new Set(['#44298c', '#1e1535', '#5b38ba', '#6d47cc', '#160f2a', '#f4f5f7']);

/** The gym's saved palette, or null when it should fall back to the CSS theme. */
export function workspacePalette(palette) {
  const saved = {};
  if (palette && typeof palette === 'object') {
    for (const key of Object.keys(FORMA_PALETTE)) {
      const norm = normalizeHexColor(palette[key]);
      if (norm) saved[key] = norm;
    }
  }
  const colors = Object.values(saved).map((color) => color.toLowerCase());
  // Nothing saved, or the old Leap starter, keeps the CSS theme.
  if (!colors.length || colors.every((color) => LEAP_STARTER.has(color))) {
    return null;
  }
  const resolved = { ...FORMA_PALETTE, ...saved };
  const matchesTheme = Object.keys(FORMA_PALETTE).every(
    (key) => resolved[key].toLowerCase() === FORMA_PALETTE[key].toLowerCase()
  );
  if (matchesTheme) return null;
  return resolved;
}

/** CSS custom properties for a gym palette, or null to keep the default theme. */
export function brandingCssVars(palette) {
  const resolved = workspacePalette(palette);
  if (!resolved) return null;
  const { navbar, primary, secondary, accent, background, text, icon } = resolved;
  const vars = {};

  const nav = normalizeHexColor(navbar);
  if (nav) {
    vars['--nav-bg'] = nav;
    vars['--nav-tab-bg'] = `color-mix(in srgb, ${nav} 82%, #000000)`;
  }
  const main = normalizeHexColor(primary);
  if (main) {
    vars['--navy'] = main;
    vars['--blue'] = main;
  }
  const second = normalizeHexColor(secondary);
  if (second) {
    vars['--navy-2'] = second;
    vars['--navy-3'] = second;
    vars['--blue-dark'] = second;
  }
  const acc = normalizeHexColor(accent);
  if (acc) vars['--accent'] = acc;
  const bg = normalizeHexColor(background);
  if (bg) vars['--bg'] = bg;
  const fg = normalizeHexColor(text);
  if (fg) vars['--t1'] = fg;
  const ic = normalizeHexColor(icon) || main || fg;
  if (ic) vars['--icon'] = ic;

  return vars;
}
