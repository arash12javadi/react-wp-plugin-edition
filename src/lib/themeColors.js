/**
 * Theme Editor → Colors. One list shared by the app and server/seo.mjs.
 *
 * Each colour becomes a `--rwpc-<id>` CSS variable. The public stylesheets read it with their own
 * original colour as the fallback, so a colour left empty keeps the theme default.
 */

/** `sample` only fills the picker while a colour is unset; the real default stays in the stylesheets. */
export const themeColorFields = [
  { id: 'primary', group: 'General', label: 'Links and accents', sample: '#2271b1' },
  { id: 'background', group: 'General', label: 'Page background', sample: '#f9fafb' },
  { id: 'surface', group: 'General', label: 'Boxes and form fields', sample: '#ffffff' },
  { id: 'border', group: 'General', label: 'Lines and borders', sample: '#e5e7eb' },
  { id: 'heading', group: 'Text', label: 'Headings', sample: '#111827' },
  { id: 'text', group: 'Text', label: 'Body text', sample: '#374151' },
  { id: 'muted', group: 'Text', label: 'Secondary text (dates, excerpts)', sample: '#6b7280' },
  { id: 'button-bg', group: 'Buttons', label: 'Button background', sample: '#4f46e5' },
  { id: 'button-text', group: 'Buttons', label: 'Button text', sample: '#ffffff' },
  { id: 'header-bg', group: 'Header and footer', label: 'Header background', sample: '#ffffff' },
  { id: 'header-text', group: 'Header and footer', label: 'Header text and menu', sample: '#374151' },
  { id: 'footer-bg', group: 'Header and footer', label: 'Footer background', sample: '#f9fafb' },
  { id: 'footer-text', group: 'Header and footer', label: 'Footer text', sample: '#6b7280' },
  { id: 'hero-bg', group: 'Header and footer', label: 'Welcome banner background', sample: '#f1eadf' },
];

/** Ready-made sets. Each sets every colour, so switching between them leaves nothing behind. */
export const themeColorPresets = [
  { id: 'default', label: 'Theme default', colors: {} },
  { id: 'ocean', label: 'Ocean', colors: { 'primary': '#0b63a8', 'background': '#f5f9fc', 'surface': '#ffffff', 'border': '#d6e4ef', 'heading': '#0c2d48', 'text': '#2b4257', 'muted': '#52677a', 'button-bg': '#0b63a8', 'button-text': '#ffffff', 'header-bg': '#ffffff', 'header-text': '#0c2d48', 'footer-bg': '#0c2d48', 'footer-text': '#d6e4ef', 'hero-bg': '#e1eff9' } },
  { id: 'forest', label: 'Forest', colors: { 'primary': '#1f6f43', 'background': '#f6f9f5', 'surface': '#ffffff', 'border': '#dbe6d8', 'heading': '#12301f', 'text': '#2f4337', 'muted': '#586b5e', 'button-bg': '#1f6f43', 'button-text': '#ffffff', 'header-bg': '#ffffff', 'header-text': '#12301f', 'footer-bg': '#12301f', 'footer-text': '#dbe6d8', 'hero-bg': '#e6f0e1' } },
  { id: 'sunset', label: 'Sunset', colors: { 'primary': '#b0401b', 'background': '#fffaf5', 'surface': '#ffffff', 'border': '#f0dfd1', 'heading': '#3d1d10', 'text': '#523426', 'muted': '#7a5c4d', 'button-bg': '#b0401b', 'button-text': '#ffffff', 'header-bg': '#ffffff', 'header-text': '#3d1d10', 'footer-bg': '#3d1d10', 'footer-text': '#f6e3d6', 'hero-bg': '#fdeadb' } },
  { id: 'royal', label: 'Royal', colors: { 'primary': '#6d28d9', 'background': '#faf8ff', 'surface': '#ffffff', 'border': '#e4ddf5', 'heading': '#25124d', 'text': '#3c2f5c', 'muted': '#665a85', 'button-bg': '#6d28d9', 'button-text': '#ffffff', 'header-bg': '#ffffff', 'header-text': '#25124d', 'footer-bg': '#25124d', 'footer-text': '#e4ddf5', 'hero-bg': '#efe8fd' } },
  { id: 'mono', label: 'Black and white', colors: { 'primary': '#111111', 'background': '#ffffff', 'surface': '#ffffff', 'border': '#dddddd', 'heading': '#000000', 'text': '#222222', 'muted': '#595959', 'button-bg': '#111111', 'button-text': '#ffffff', 'header-bg': '#ffffff', 'header-text': '#111111', 'footer-bg': '#111111', 'footer-text': '#eeeeee', 'hero-bg': '#f2f2f2' } },
  { id: 'midnight', label: 'Midnight (dark)', colors: { 'primary': '#38bdf8', 'background': '#0f172a', 'surface': '#1e293b', 'border': '#334155', 'heading': '#ffffff', 'text': '#e2e8f0', 'muted': '#cbd5e1', 'button-bg': '#f59e0b', 'button-text': '#111827', 'header-bg': '#020617', 'header-text': '#e2e8f0', 'footer-bg': '#020617', 'footer-text': '#cbd5e1', 'hero-bg': '#1e293b' } },
];

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Keeps known ids with a hex value and nothing else: these strings are written into a <style>
 * element, so anything freer than a hex colour could add CSS rules of its own.
 * @param {unknown} raw
 * @returns {Record<string, string>}
 */
export const normalizeThemeColors = (raw) => {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @type {Record<string, string>} */
  const colors = {};
  for (const { id } of themeColorFields) {
    const value = typeof source[id] === 'string' ? source[id].trim() : '';
    if (!HEX.test(value)) continue;
    const hex = value.toLowerCase();
    colors[id] = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  }
  return colors;
};

/**
 * @param {unknown} raw
 * @returns {string} '' when no colour is set.
 */
export const themeColorCss = (raw) => {
  const colors = normalizeThemeColors(raw);
  const entries = Object.entries(colors);
  if (!entries.length) return '';
  const variables = entries.map(([id, value]) => `--rwpc-${id}:${value};`);
  if (colors['button-bg']) variables.push(`--rwpc-button-hover:color-mix(in srgb, ${colors['button-bg']} 85%, #000);`);
  const rules = [`:root{${variables.join('')}}`];
  // The header and footer are boxed on wide screens: carry their background to the screen edges.
  const bleed = (selector, value) => `${selector}{background:${value};border-image:linear-gradient(${value},${value}) fill 0 / / 0 100vmax;}`;
  if (colors['header-bg']) rules.push(bleed('.rwp-header', colors['header-bg']));
  if (colors['footer-bg']) rules.push(bleed('.rwp-footer,.rwp-footer-columns', colors['footer-bg']));
  if (colors['footer-text']) rules.push(`.rwp-footer a,.rwp-footer-columns a{color:${colors['footer-text']};}`);
  return rules.join('\n');
};

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Text and background pairs that must stay readable. */
const pairs = [
  ['text', 'background'], ['heading', 'background'], ['muted', 'background'], ['primary', 'background'],
  ['button-text', 'button-bg'], ['header-text', 'header-bg'], ['footer-text', 'footer-bg'],
];

/**
 * Pairs below the WCAG AA contrast of 4.5:1, where at least one of the two was chosen by hand.
 * @param {unknown} raw
 * @returns {string[]}
 */
export const themeColorWarnings = (raw) => {
  const colors = normalizeThemeColors(raw);
  const field = (id) => themeColorFields.find((item) => item.id === id);
  return pairs.flatMap(([front, back]) => {
    if (!colors[front] && !colors[back]) return [];
    const [a, b] = [front, back].map((id) => luminance(colors[id] || field(id).sample));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    return ratio < 4.5 ? [`“${field(front).label}” may be hard to read on “${field(back).label}”.`] : [];
  });
};
