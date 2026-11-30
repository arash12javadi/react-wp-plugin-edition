/**
 * The loading screen (preloader): what a visitor sees while the site boots. Settings → Loading Screen
 * edits it; the `rwp_preloader` option stores it (public read: it is shown to every visitor).
 *
 * Plain JavaScript because four places read it: the browser (the settings screen and `BootSplash`), the
 * Node server (`server/seo.mjs`, which writes it into the HTML it serves so even a first visit gets it),
 * and `vite.config.js` (which bakes the saved one into `dist/index.html` for hosts that serve the file
 * as it is, such as Vercel). The overlay itself is painted by `index.html` before any JavaScript bundle
 * runs, so the one function that applies these settings to it lives there, as an inline script
 * (`window.__rwpApplyPreloader`); `BootSplash.tsx` draws the same thing in React for later waits.
 *
 * Nothing here can inject markup: text goes in as text, the image is an `<img src>` limited to http(s)
 * or a path on this site, colours are `#rrggbb` only, and the custom CSS is written into a `<style>`
 * element's text (never parsed as HTML; `<` is escaped wherever it is embedded in a page).
 */

export const PRELOADER_OPTION = 'rwp_preloader';
/** localStorage key: the last settings this browser saw, applied before the next first paint. */
export const PRELOADER_CACHE_KEY = 'rwp_preloader';

export const preloaderStyles = Object.freeze({
  logo: 'The React-WP logo, animated (default)',
  spinner: 'A spinning ring',
  dots: 'Three bouncing dots',
  bar: 'A thin progress bar only',
  image: 'Your own image or logo',
});

export const preloaderImageAnimations = Object.freeze({
  pulse: 'Pulse',
  float: 'Float up and down',
  spin: 'Spin',
  none: 'No animation',
});

export const preloaderPlacements = Object.freeze({
  everywhere: 'Everywhere (public site and admin)',
  site: 'Public site only',
  admin: 'Admin and page builder only',
});

export const defaultPreloaderSettings = Object.freeze({
  enabled: true,
  style: 'logo',
  show_on: 'everywhere',
  /** '' keeps the built-in colours. */
  background: '',
  accent: '',
  text_color: '',
  /** The line under the animation. 'React-WP' is the built-in two-colour name; '' shows nothing. */
  title: 'React-WP',
  show_status: true,
  show_progress: true,
  image_url: '',
  image_size: 96,
  image_animation: 'pulse',
  custom_css: '',
});

const HEX = /^#[0-9a-f]{6}$/i;

/** An image address the loading screen may load: http(s), or a path on this site. */
export function safePreloaderImage(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/^\/(?![/\\])[^\s"'<>`]*$/.test(text)) return text.slice(0, 1000);
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) && !/["'<>`\s]/.test(text) ? text.slice(0, 1000) : '';
  } catch {
    return '';
  }
}

/** The stored option (string or object) over the defaults, every field checked. Never throws. */
export function normalizePreloaderSettings(stored) {
  let value = stored;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  if (!value || typeof value !== 'object') value = {};
  const pick = (key, allowed) => (Object.prototype.hasOwnProperty.call(allowed, value[key]) ? value[key] : defaultPreloaderSettings[key]);
  const color = (key) => (HEX.test(String(value[key] || '')) ? String(value[key]) : '');
  const size = Number(value.image_size);
  const image = safePreloaderImage(value.image_url);
  const style = pick('style', preloaderStyles);
  return {
    enabled: value.enabled !== false,
    style: style === 'image' && !image ? 'logo' : style,
    show_on: pick('show_on', preloaderPlacements),
    background: color('background'),
    accent: color('accent'),
    text_color: color('text_color'),
    title: typeof value.title === 'string' ? value.title.replace(/[\r\n]+/g, ' ').slice(0, 80) : defaultPreloaderSettings.title,
    show_status: value.show_status !== false,
    show_progress: value.show_progress !== false,
    image_url: image,
    image_size: Number.isFinite(size) ? Math.min(320, Math.max(24, Math.round(size))) : defaultPreloaderSettings.image_size,
    image_animation: pick('image_animation', preloaderImageAnimations),
    custom_css: typeof value.custom_css === 'string' ? value.custom_css.slice(0, 8000) : '',
  };
}

/** True when the settings are the defaults, so nothing needs writing into a page. */
export function isDefaultPreloader(settings) {
  const normalized = normalizePreloaderSettings(settings);
  return Object.keys(defaultPreloaderSettings).every((key) => normalized[key] === defaultPreloaderSettings[key]);
}

/**
 * `<script>window.<name>=…;</script>` for a page. Written for the defaults too: it is what tells a browser
 * that remembered older settings that they were reset. `<` is escaped so a `</script>` typed into the
 * custom CSS cannot close the tag.
 */
export function preloaderScriptTag(settings, name = '__RWP_PRELOADER__') {
  const normalized = normalizePreloaderSettings(settings);
  const json = JSON.stringify(normalized).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<script>window.${name}=${json};</script>`;
}
