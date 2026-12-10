/**
 * Static pages: chosen pages served as finished HTML, so a visitor's first view needs no JavaScript.
 *
 * The RWP Static Pages plugin (`plugins/rwp-static-pages`) takes a snapshot of a page in the owner's
 * browser and saves it in `public.rwp_static_pages`. This module is the other half, shared by every host:
 *
 * - `writeStaticPages` runs after `vite build` (`vite.config.js`). It copies the app shell to
 *   `dist/__shell.html` and writes each saved snapshot as `dist/<path>/index.html` (the homepage replaces
 *   `dist/index.html`). Vercel then serves those files as they are; `vercel.json` sends every other path to
 *   the shell, so a page that is not static never receives the homepage's HTML.
 * - `htmlTemplateFor` tells `server.mjs` and the universal Node server which file to render for a path.
 *
 * A static file is the ordinary app shell plus the snapshot: the same bundle, config and loading screen,
 * with the page's HTML and the CSS it uses written in. The browser paints the snapshot at once; the app
 * boots behind it and takes over when its first screen is ready (`src/lib/staticSnapshot.ts`). The small
 * script written into the head falls back to the ordinary boot for a visitor the snapshot is not for: a
 * signed-in visitor, a visitor reading another language, or a different address.
 *
 * Nothing here fails a build: a snapshot that cannot be read or does not pass the checks is left out and
 * reported, and that page boots the ordinary way. Only the shell copy is required, because without it
 * Vercel would have no page for any other address.
 */
import { existsSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The app shell every non-static address is answered with. Written by every build. */
export const STATIC_SHELL_FILE = '__shell.html';
export const STATIC_PAGES_TABLE = 'rwp_static_pages';

/** Limits, in step with the table's constraints (`plugins/rwp-static-pages/schema.sql`). */
export const STATIC_HTML_MAX = 2_000_000;
export const STATIC_CSS_MAX = 1_000_000;
export const STATIC_LINKS_MAX = 20;

/** Addresses that belong to the app itself and are never served from a snapshot. */
const RESERVED = /^\/(?:admin|builder|api|assets|auth|uploads|login|register|lost-password|account|my-account|cart|checkout|__[^/]*)(?:\/|$)/i;
const SEGMENT = /^[\p{L}\p{N}._~-]+$/u;

/**
 * The canonical form of a static page's address, or '' when it is not one: `/`, or `/a` and `/a/b` made
 * of letters (any script), digits and `. _ ~ -`. No query, no fragment, no `.`/`..` segments, no trailing
 * slash, at most 200 characters, never an app address (`/admin`, `/api/…`, account and shop pages).
 */
export function normalizeStaticPath(value) {
  let text = String(value ?? '').trim();
  if (!text.startsWith('/') || text.length > 200) return '';
  try {
    text = decodeURIComponent(text);
  } catch {
    return '';
  }
  text = text.normalize('NFC').replace(/\/+$/, '') || '/';
  if (text === '/') return '/';
  if (RESERVED.test(text)) return '';
  const segments = text.slice(1).split('/');
  if (segments.some((segment) => !SEGMENT.test(segment) || segment === '.' || segment === '..')) return '';
  return text;
}

/** Where a static page is written under `dist/`, relative and with `/` separators. */
export function staticFileFor(pagePath) {
  const clean = normalizeStaticPath(pagePath);
  if (!clean) return '';
  return clean === '/' ? 'index.html' : `${clean.slice(1)}/index.html`;
}

const escapeAttribute = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeText = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Escapes every `<` that could start a tag, so CSS cannot close its <style> element. A `<` before a space,
 * `=` or a digit starts no tag and is left alone: it is the range operator of `@media (width <= 700px)`,
 * where a CSS escape is not read as `<` and the whole query stops matching.
 */
const safeCss = (css) => String(css ?? '').replace(/<(?=[a-z/!?])/gi, '\\3c ');

const LANG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/**
 * Why a snapshot must not be served, or '' when it may. The browser that took it already removed scripts
 * and event handlers (`plugins/rwp-static-pages/lib/capture.ts`); this is the second check, on the server,
 * so a row written some other way is refused rather than trusted.
 */
export function snapshotProblem(row) {
  const html = typeof row?.html === 'string' ? row.html : '';
  const css = typeof row?.css === 'string' ? row.css : '';
  if (!normalizeStaticPath(row?.path)) return 'its address is not a page address';
  if (!html.trim()) return 'it is empty';
  if (html.length > STATIC_HTML_MAX) return 'its HTML is larger than 2 MB';
  if (css.length > STATIC_CSS_MAX) return 'its CSS is larger than 1 MB';
  if (/<\s*\/?\s*(?:script|html|head|body|base|meta)\b/i.test(html)) return 'it contains a script or document tag';
  if (/<[^>]*\son[a-z]+\s*=/i.test(html)) return 'it contains an inline event handler';
  if (/(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:/i.test(html)) return 'it contains a javascript: link';
  return '';
}

/** Stylesheet addresses a snapshot may load: https, or a path on this site. Nothing else. */
const httpsLinks = (value) => (Array.isArray(value) ? value : [])
  .filter((link) => typeof link === 'string' && link.length <= 2000 && /^(?:https:\/\/|\/(?!\/))[^\s"'<>\\]+$/i.test(link))
  .slice(0, STATIC_LINKS_MAX);

/**
 * The script written into a static page's head, before anything is painted. It decides whether this
 * visitor gets the snapshot: not on another address (the file was served for a path it was not taken
 * for), not while the plugin takes a snapshot (`?rwp_static_capture=1`), not for a signed-in visitor
 * (their header and account links differ), and not for a visitor whose saved language differs. Otherwise
 * the snapshot shows and the app takes over when ready; a late fallback reveals the app if that hand-over
 * never comes.
 */
const guardScript = (pagePath, lang) => `<script>(function(){var d=document.documentElement,p=${JSON.stringify(pagePath)},l=${JSON.stringify(String(lang || '').toLowerCase().split('-')[0])},off=false;
try{var here=decodeURIComponent(location.pathname).replace(/\\/+$/,'')||'/';if(here.normalize)here=here.normalize('NFC');if(here!==p||/[?&]rwp_static_capture=/.test(location.search))off=true;}catch(e){off=true;}
try{for(var i=0;!off&&i<localStorage.length;i++){var k=localStorage.key(i)||'';if(k==='rwp_universal_token'||/^sb-.+-auth-token$/.test(k))off=true;}var s=localStorage.getItem('rwp_locale');if(s&&l&&s.toLowerCase().split('-')[0]!==l)off=true;}catch(e){}
if(off){d.classList.add('rwp-static-off');return;}
window.addEventListener('load',function(){setTimeout(function(){if(d.classList.contains('rwp-static-done'))return;var r=document.getElementById('root');if(r&&r.children.length){d.classList.add('rwp-static-done');['rwp-static','rwp-static-page-css'].forEach(function(i){var s=document.getElementById(i);if(s&&s.parentNode)s.parentNode.removeChild(s);});}},20000);});})();</script>`;

/**
 * The styles every static page carries. The snapshot is visible by default, so a visitor or crawler
 * without JavaScript still reads the page; the loading screen and the app's own root are hidden until
 * the app takes over (`rwp-static-done`) or the guard turns the snapshot off (`rwp-static-off`).
 */
const BASE_CSS = [
  'html[data-rwp-static]:not(.rwp-static-off) #rwp-boot{display:none!important}',
  'html[data-rwp-static]:not(.rwp-static-off):not(.rwp-static-done) #root{position:absolute!important;top:0;left:0;width:100%;height:0!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important}',
  'html.rwp-static-off #rwp-static,html.rwp-static-done #rwp-static{display:none!important}',
  '.rwp-static-live{display:block;width:var(--rwp-static-w,auto);max-width:100%;min-height:var(--rwp-static-h,1.5em);border-radius:8px;background:linear-gradient(90deg,rgb(148 163 184/14%),rgb(148 163 184/28%),rgb(148 163 184/14%));background-size:200% 100%;animation:rwp-static-shimmer 1.4s ease-in-out infinite}',
  'span.rwp-static-live{display:inline-block;min-width:4em;vertical-align:middle}',
  '@keyframes rwp-static-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}',
  '@media (prefers-reduced-motion:reduce){.rwp-static-live{animation:none}}',
].join('\n');

/**
 * The static page for one snapshot: the shell with the snapshot's language, title, CSS and HTML written
 * in. Returns '' when the shell lacks the markers this needs (an index.html changed by hand), so the
 * caller keeps the ordinary shell for that page.
 */
export function composeStaticPage(shellHtml, row) {
  const shell = String(shellHtml ?? '');
  const pagePath = normalizeStaticPath(row?.path);
  if (!pagePath || !/<html\b[^>]*>/i.test(shell) || !shell.includes('</head>') || !shell.includes('<div id="root"></div>')) return '';
  const lang = LANG.test(String(row?.lang || '')) ? String(row.lang) : '';
  const dir = row?.dir === 'rtl' ? 'rtl' : row?.dir === 'ltr' ? 'ltr' : '';
  const links = httpsLinks(row?.head_links).map((href) => `<link rel="stylesheet" href="${escapeAttribute(href)}" />`).join('\n    ');
  const title = typeof row?.title === 'string' && row.title.trim() ? row.title.trim().slice(0, 300) : '';
  const head = [
    guardScript(pagePath, lang),
    links,
    `<style id="rwp-static-css">\n${BASE_CSS}\n</style>`,
    // Apart from the base rules, so the app can remove it when it takes over.
    `<style id="rwp-static-page-css">\n${safeCss(row?.css)}\n</style>`,
  ].filter(Boolean).join('\n    ');
  let html = shell.replace(/<html\b([^>]*)>/i, (_tag, attributes) => {
    const kept = String(attributes).replace(/\s(?:lang|dir|data-rwp-static)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return `<html${kept}${lang ? ` lang="${escapeAttribute(lang)}"` : ''}${dir ? ` dir="${dir}"` : ''} data-rwp-static="${escapeAttribute(pagePath)}">`;
  });
  if (title) html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeText(title)}</title>`);
  html = html.replace('</head>', () => `  ${head}\n  </head>`);
  // After #root, so `getElementById` finds the app's own element first while both are in the page.
  return html.replace('<div id="root"></div>', () => `<div id="root"></div>\n    <div id="rwp-static">${row.html}</div>`);
}

/** The ids in a stored `rwp_active_plugins` value (a JSON array, or a comma list). */
export function activePluginIdsFrom(value) {
  if (Array.isArray(value)) return value.map(String);
  const text = String(value ?? '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // Not JSON: a comma list.
  }
  return text.split(',').map((id) => id.trim()).filter(Boolean);
}

/**
 * False only when the site has a saved plugin list without RWP Static Pages in it (deactivated). No list
 * at all means the defaults, which include it; a list that cannot be read is not a reason to drop pages.
 */
async function pluginActive(base, headers, fetchImpl, timeoutMs) {
  try {
    const response = await fetchImpl(`${base}/options?option_name=eq.rwp_active_plugins&select=option_value`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return true;
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) return true;
    return activePluginIdsFrom(rows[0]?.option_value).includes('rwp-static-pages');
  } catch {
    return true;
  }
}

/**
 * The saved snapshots, read with the publishable key: the table is readable by anyone for enabled rows,
 * because what it holds is the public page. [] when the site is not on Supabase, the plugin's table does
 * not exist, or the read fails or takes longer than `timeoutMs`.
 */
export async function fetchStaticSnapshots(config, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (!config || config.dbType !== 'supabase' || !config.supabaseUrl || !config.supabasePublishableKey) return [];
  const key = config.supabasePublishableKey;
  const base = `${String(config.supabaseUrl).replace(/\/+$/, '')}/rest/v1`;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    if (!(await pluginActive(base, headers, fetchImpl, timeoutMs))) return [];
    const url = `${base}/${STATIC_PAGES_TABLE}?select=path,html,css,head_links,lang,dir,title&enabled=eq.true&limit=200`;
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return [];
    const rows = await response.json();
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/**
 * After a build: `dist/__shell.html`, then one file per snapshot that passes `snapshotProblem`.
 * Returns what was written and what was skipped (with the reason), for the build log.
 *
 * @param {{ distDir: string, config?: any, snapshots?: any[] | null, fetchImpl?: typeof fetch }} options
 *   `snapshots` skips the database read (tests, and a host that already has the rows).
 */
export async function writeStaticPages({ distDir, config = null, snapshots = null, fetchImpl } = {}) {
  const indexPath = path.join(distDir, 'index.html');
  const shellPath = path.join(distDir, STATIC_SHELL_FILE);
  // Required: vercel.json answers every non-file address with this file. On a second run over the same
  // build, index.html may already be the homepage's snapshot: the shell from the first run is the app,
  // and index.html goes back to it, so a homepage no longer static does not keep its old snapshot.
  const indexHtml = await readFile(indexPath, 'utf8');
  // "rwp-seo-build": the homepage's meta tags were written into it (server/vercelSeo.mjs).
  if (/<html\b[^>]*\sdata-rwp-static=|<meta name="rwp-seo-build"/i.test(indexHtml) && existsSync(shellPath)) await copyFile(shellPath, indexPath);
  else await copyFile(indexPath, shellPath);
  const shell = await readFile(shellPath, 'utf8');
  const rows = Array.isArray(snapshots) ? snapshots : await fetchStaticSnapshots(config, { fetchImpl });
  const written = [];
  const skipped = [];
  const seen = new Set();
  for (const row of rows) {
    const pagePath = normalizeStaticPath(row?.path);
    const problem = snapshotProblem(row) || (seen.has(pagePath) ? 'its address is listed twice' : '');
    if (problem) {
      skipped.push({ path: String(row?.path ?? ''), reason: problem });
      continue;
    }
    const html = composeStaticPage(shell, row);
    if (!html) {
      skipped.push({ path: pagePath, reason: 'index.html is missing the markers a static page needs' });
      continue;
    }
    const target = path.join(distDir, ...staticFileFor(pagePath).split('/'));
    // An address that is already a real file or folder of the build (a public/ asset) keeps its file.
    const folder = path.dirname(target);
    if (pagePath !== '/' && existsSync(folder) && !existsSync(target)) {
      skipped.push({ path: pagePath, reason: 'a file of the build already uses this address' });
      continue;
    }
    await mkdir(folder, { recursive: true });
    await writeFile(target, html, 'utf8');
    seen.add(pagePath);
    written.push(pagePath);
  }
  return { written, skipped };
}

/** The app shell under `distDir`, relative: `__shell.html`, or `index.html` on a build older than the shell copy. */
export const shellTemplateFor = (distDir) => (existsSync(path.join(distDir, STATIC_SHELL_FILE)) ? STATIC_SHELL_FILE : 'index.html');

/**
 * Which file under `distDir` a page address is rendered from, relative: the snapshot for that address
 * when the build wrote one, otherwise the shell (`index.html` on a build older than the shell copy). The
 * homepage is always `index.html`, which is the snapshot when the homepage is static.
 */
export function htmlTemplateFor(distDir, pathname) {
  const shell = shellTemplateFor(distDir);
  let decoded = '';
  try {
    decoded = decodeURIComponent(String(pathname ?? ''));
  } catch {
    return shell;
  }
  const clean = normalizeStaticPath(decoded || '/');
  if (clean === '/') return 'index.html';
  if (!clean) return shell;
  const relative = staticFileFor(clean);
  const absolute = path.resolve(distDir, ...relative.split('/'));
  if (!absolute.startsWith(`${path.resolve(distDir)}${path.sep}`)) return shell;
  try {
    return statSync(absolute).isFile() ? relative : shell;
  } catch {
    return shell;
  }
}
