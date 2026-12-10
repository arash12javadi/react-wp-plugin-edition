/**
 * Renders real meta tags into the HTML response. Facebook, X, LinkedIn, WhatsApp and Slack
 * never execute JavaScript, so tags set by React alone would leave link previews blank.
 */

import { sanitizeTrackingHtml } from '../src/lib/scriptSanitizer.js';
import { themeColorCss } from '../src/lib/themeColors.js';
import { preloaderScriptTag } from '../src/lib/preloader.js';

// Kept in step with src/lib/platform.ts (a .ts file the server does not import).
const PLATFORM_NAME = 'React-WP';

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const stripTags = (html) => String(html ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

// For a description made from page content: no shortcodes, and entities decoded, or `&amp;` is escaped a
// second time and shows as "&amp;" in search results. The result is always escaped again when written.
const truncate = (text, words) => {
  const plain = stripTags(text)
    .replace(/\[\/?rwp[\w-]*[^\]]*\]/gi, ' ')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_match, name) => ENTITIES[name]);
  const parts = plain.split(/\s+/).filter(Boolean);
  return parts.length <= words ? parts.join(' ') : `${parts.slice(0, words).join(' ')}…`;
};

const get = async (baseUrl, key, path) => {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!response.ok) return null;
  return response.json();
};

const optionsMap = async (baseUrl, key) => {
  const rows = await get(baseUrl, key, 'options?select=option_name,option_value&option_name=in.(site_title,site_tagline,site_description,site_icon,home_page_id,rwp_app_settings,rwp_preloader,cookie_consent_enabled,cookie_consent_scripts_category)');
  return (rows || []).reduce((result, row) => {
    result[row.option_name] = row.option_value;
    return result;
  }, {});
};

const readAppSettings = (value) => {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

/** The site-wide values `buildSeoTags` needs, for a caller that renders many pages (`vercelSeo.mjs`). */
export async function readSeoSettings(config, fetchImpl = globalThis.fetch) {
  const key = config.supabasePublishableKey;
  const response = await fetchImpl(`${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/options?select=option_name,option_value&option_name=in.(site_title,site_tagline,site_description,site_icon,home_page_id,rwp_app_settings)`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`options returned HTTP ${response.status}`);
  const options = Object.fromEntries((await response.json()).map((row) => [row.option_name, row.option_value]));
  return { options, app: readAppSettings(options.rwp_app_settings) };
}

/**
 * The admin and the page builder get no SEO tags or tracking scripts, but they still need the
 * site title: without it the tab shows index.html's placeholder until the app replaces it.
 */
export async function renderEditorInjections(config) {
  const empty = { head: '', bodyStart: '' };
  if (!config?.supabaseUrl || !config?.supabasePublishableKey) return empty;
  try {
    const rows = await get(config.supabaseUrl, config.supabasePublishableKey, 'options?select=option_name,option_value&option_name=in.(site_title,rwp_preloader)');
    if (!Array.isArray(rows)) return empty;
    const values = Object.fromEntries(rows.map((row) => [row.option_name, row.option_value]));
    // Settings → Loading Screen, so the admin's own loading screen is right on the first paint too.
    const head = [values.site_title ? `<title>${escapeHtml(values.site_title)}</title>` : '', preloaderScriptTag(values.rwp_preloader)].filter(Boolean).join('\n    ');
    return { head, bodyStart: '' };
  } catch {
    return empty;
  }
}

/**
 * Everything written into the HTML response for a public path: SEO tags for <head>, and the
 * tracking snippets from App Settings → SEO. Scripts are written here rather than by React so
 * tag managers load before the app, and the <meta name="rwp-scripts"> marker tells the browser
 * not to inject them a second time. Any failure degrades to an unadorned page, never a 500.
 *
 * The Theme Editor's CSS, <head> code and footer scripts go in `headEnd` (just before </head>,
 * so the CSS comes after the app's stylesheet and wins at equal specificity) and `bodyEnd`.
 * <meta name="rwp-theme"> tells applyThemeDocument not to inject the scripts again.
 */
export async function renderDocumentInjections(pathname, origin, config) {
  const empty = { head: '', bodyStart: '', headEnd: '', bodyEnd: '' };
  if (!config?.supabaseUrl || !config?.supabasePublishableKey) return empty;
  try {
    const [options, theme] = await Promise.all([
      optionsMap(config.supabaseUrl, config.supabasePublishableKey),
      readTheme(config.supabaseUrl, config.supabasePublishableKey),
    ]);
    const app = readAppSettings(options.rwp_app_settings);
    const seoTags = await renderSeoTags(pathname, origin, config, options, app);
    // Settings → Cookies & Privacy: when the banner is on and the tags wait for a yes, they are left out
    // of the HTML and no marker is written, so the browser injects them once the visitor allows them
    // (App.tsx). Written here they would run before anyone had been asked.
    const gated = !/^(false|0|off|no)$/i.test(String(options.cookie_consent_enabled ?? 'true').trim())
      && ['preferences', 'analytics', 'marketing'].includes(String(options.cookie_consent_scripts_category ?? 'analytics').trim());
    const headScripts = gated ? '' : sanitizeTrackingHtml(app.seo?.header_script || '').html;
    const bodyScripts = gated ? '' : sanitizeTrackingHtml(app.seo?.body_script || '').html;
    return {
      // Settings → Loading Screen: read by the overlay script in index.html before the first paint.
      head: [seoTags, gated ? '' : '<meta name="rwp-scripts" content="server">', preloaderScriptTag(options.rwp_preloader), headScripts].filter(Boolean).join('\n    '),
      bodyStart: bodyScripts,
      ...renderTheme(theme),
    };
  } catch {
    return empty;
  }
}

// null when the schema has not been applied or the request failed; the browser then injects nothing
// itself either, because there is nothing saved to inject.
const readTheme = async (baseUrl, key) => {
  try {
    const rows = await get(baseUrl, key, 'theme_settings?select=custom_header_code,custom_footer_code,custom_css,custom_comments_css,layout_structure&limit=1');
    return Array.isArray(rows) ? rows[0] || null : null;
  } catch {
    return null;
  }
};

/** Mirrors themeStylesheet and applyThemeDocument in the app. */
const renderTheme = (theme) => {
  if (!theme) return { headEnd: '', bodyEnd: '' };
  const css = [themeColorCss(theme.layout_structure?.colors), theme.custom_css, theme.custom_comments_css].filter((part) => String(part || '').trim()).join('\n\n');
  // "</style" would end the element early and turn the rest of the CSS into page markup.
  const style = css ? `<style id="rwp-theme-css">${css.replace(/<\/(style)/gi, '<\\/$1')}</style>` : '';
  return {
    headEnd: ['<meta name="rwp-theme" content="server">', style, sanitizeTrackingHtml(theme.custom_header_code || '').html].filter(Boolean).join('\n    '),
    bodyEnd: sanitizeTrackingHtml(theme.custom_footer_code || '').html,
  };
};

/**
 * Builds the SEO block for a request path. Returns an empty string on any failure so a
 * slow or unreachable database degrades to an unadorned page rather than a 500.
 */
async function renderSeoTags(pathname, origin, config, options, app) {
  const { supabaseUrl: baseUrl, supabasePublishableKey: key } = config;

  try {
    const slug = pathname.replace(/^\/+|\/+$/g, '').replace(/^(posts|pages)\//, '');
    let page = null;
    const category = /^category\/([^/]+)$/.exec(slug)?.[1];
    if (category) {
      const rows = await get(baseUrl, key, `categories?slug=eq.${encodeURIComponent(decodeURIComponent(category))}&select=name,slug,description&limit=1`);
      if (rows?.[0]) page = categoryAsPage(rows[0], options);
    } else if (slug) {
      const rows = await get(baseUrl, key, `pages?slug=eq.${encodeURIComponent(slug)}&status=eq.published&limit=1`);
      page = rows?.[0] || null;
    } else if (options.home_page_id) {
      const rows = await get(baseUrl, key, `pages?id=eq.${encodeURIComponent(options.home_page_id)}&status=eq.published&limit=1`);
      page = rows?.[0] || null;
    }

    return buildSeoTags({ page, slug, origin, options, app });
  } catch {
    return '';
  }
}

/** A category archive described the way `buildSeoTags` reads a page. */
export const categoryAsPage = (category, options) => ({
  title: category.name,
  meta_description: category.description?.trim() || `Posts in ${category.name} on ${options.site_title || 'React-WP'}.`,
});

/** The meta tags for one page (`page` null: an address with no page of its own). `slug` '' is the homepage. */
export function buildSeoTags({ page, slug, origin, options, app }) {
  const siteTitle = options.site_title || 'React-WP';
  const tagline = options.site_tagline || options.site_description || '';
  const cleanOrigin = origin.replace(/\/$/, '');
  const title = page?.seo_title?.trim()
    || (page?.title ? `${page.title} — ${siteTitle}` : siteTitle);
  const description = page?.meta_description?.trim()
    || page?.excerpt?.trim()
    || (page?.content ? truncate(page.content, 30) : tagline);
  const canonical = page?.canonical_url?.trim()
    || (slug ? `${cleanOrigin}/${slug}` : cleanOrigin);
  const image = page?.og_image?.trim() || options.site_icon || '';
  const keywords = app.seo?.meta_keywords_enabled === true ? page?.meta_keywords?.trim() || '' : '';

  return [
    `<title>${escapeHtml(title)}</title>`,
    // Names the software, as WordPress does: a plain, true statement that search engines and site-survey tools read.
    `<meta name="generator" content="${escapeHtml(PLATFORM_NAME)}">`,
    description && `<meta name="description" content="${escapeHtml(description)}">`,
    keywords && `<meta name="keywords" content="${escapeHtml(keywords)}">`,
    page?.noindex && '<meta name="robots" content="noindex, nofollow">',
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:site_name" content="${escapeHtml(siteTitle)}">`,
    `<meta property="og:title" content="${escapeHtml(page?.og_title?.trim() || title)}">`,
    description && `<meta property="og:description" content="${escapeHtml(page?.og_description?.trim() || description)}">`,
    `<meta property="og:type" content="${page?.is_post ? 'article' : 'website'}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    image && `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta name="twitter:card" content="${escapeHtml(page?.twitter_card || 'summary_large_image')}">`,
    image && `<meta name="twitter:image" content="${escapeHtml(image)}">`,
  ].filter(Boolean).join('\n    ');
}
