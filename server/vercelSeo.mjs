/**
 * SEO on Vercel, where `server.mjs` does not run.
 *
 * - `/robots.txt` and `/sitemap.xml`: answered on request by `api/seo.mjs` (`seoFile`), with the same
 *   generators `server.mjs` uses, so a newly published page is in the sitemap without a deploy.
 * - Meta tags: written into the build by `writeSeoHeads` (`vite.config.js`, only when `VERCEL` is set) as
 *   `dist/<slug>/index.html`, which Vercel serves before the shell rewrite. They are as old as the last
 *   deploy. Never run it for a Node server: that one injects the tags per request and would add them twice.
 *
 * Both read with the publishable key, so they can only name what a visitor can already see.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { configureSecuritySettings, refreshSecuritySettings, securitySettings } from './middleware/securitySettings.mjs';
import { buildSeoTags, categoryAsPage, readSeoSettings } from './seo.mjs';
import { buildRobots, buildSitemap } from './sitemap.mjs';
import { normalizeStaticPath, shellTemplateFor, staticFileFor } from './staticPages.mjs';

/** Marks a file this module wrote, so `writeStaticPages` never mistakes it for the untouched app shell. */
export const SEO_BUILD_MARKER = '<meta name="rwp-seo-build" content="1">';

const originOf = (value) => {
  try {
    const url = new URL(String(value || '').trim());
    return /^https?:$/.test(url.protocol) && url.hostname ? url.origin : '';
  } catch {
    return '';
  }
};

/** `SITE_URL`, else the request's host (when it looks like one), else Vercel's production domain. */
export function seoOrigin(env, headers = {}) {
  const fixed = originOf(env.SITE_URL);
  if (fixed) return fixed;
  const host = String(headers['x-forwarded-host'] || headers.host || env.VERCEL_PROJECT_PRODUCTION_URL || '').split(',')[0].trim().toLowerCase();
  return /^[a-z0-9.-]+(?::\d{1,5})?$/.test(host) ? `https://${host}` : '';
}

/** The answer for `file` = `robots` or `sitemap`: `{ status, type, cache, body }`. */
export async function seoFile(file, { config, origin }) {
  const text = 'text/plain; charset=utf-8';
  const missing = { status: 404, type: text, cache: 'no-store', body: 'Not found.\n' };
  if ((file !== 'robots' && file !== 'sitemap') || !origin) return missing;
  configureSecuritySettings(config);
  await refreshSecuritySettings();
  if (file === 'robots') {
    return { status: 200, type: text, cache: 'public, max-age=0, s-maxage=300', body: buildRobots(origin) };
  }
  if (!securitySettings().sitemap_enabled) {
    return { ...missing, body: 'The sitemap is switched off for this site (Settings → Security → SEO & indexing).\n' };
  }
  return { status: 200, type: 'application/xml; charset=utf-8', cache: 'public, max-age=0, s-maxage=3600', body: await buildSitemap(origin, config) };
}

/** `shell` with `tags` in place of its placeholder title and `<!--rwp-seo-->`; '' when it has no marker. */
const withTags = (shell, tags) => {
  if (!tags || !shell.includes('<!--rwp-seo-->')) return '';
  return shell
    .replace(/\s*<title>[\s\S]*?<\/title>/i, '')
    .replace('<!--rwp-seo-->', () => `${SEO_BUILD_MARKER}\n    ${tags}`);
};

/**
 * After `writeStaticPages`: one HTML file with its own meta tags per published page, post and category
 * archive, over the
 * static snapshot where there is one. Nothing here fails a build; returns the addresses written.
 */
export async function writeSeoHeads({ distDir, config, origin, fetchImpl = globalThis.fetch }) {
  if (!origin || config?.dbType !== 'supabase' || !config.supabaseUrl || !config.supabasePublishableKey) return [];
  let rows;
  let options;
  let app;
  let categories = [];
  try {
    const key = config.supabasePublishableKey;
    const base = `${String(config.supabaseUrl).replace(/\/+$/, '')}/rest/v1`;
    const response = await fetchImpl(`${base}/pages?select=*&status=eq.published&order=updated_at.desc&limit=1000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return [];
    rows = await response.json();
    ({ options, app } = await readSeoSettings(config, fetchImpl));
    const listed = await fetchImpl(`${base}/categories?select=name,slug,description&limit=1000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (listed.ok) categories = await listed.json();
  } catch {
    return [];
  }
  const pages = (Array.isArray(rows) ? rows : []).filter((row) => row?.slug && !row.is_site_template);
  const home = pages.find((page) => String(page.id) === String(options.home_page_id || '')) || null;
  // Parents before children, so a page's own folder does not already exist because of a child.
  const targets = [
    { address: '/', page: home, slug: '' },
    ...pages.map((page) => ({ address: normalizeStaticPath(`/${page.slug}`), page, slug: page.slug }))
      .filter((target) => target.address && target.address !== '/')
      .sort((a, b) => a.address.length - b.address.length),
    ...(Array.isArray(categories) ? categories : [])
      .filter((row) => row?.slug && row.name)
      .map((row) => ({ address: normalizeStaticPath(`/category/${row.slug}`), page: categoryAsPage(row, options), slug: `category/${row.slug}` }))
      .filter((target) => target.address),
  ];
  const shell = await readFile(path.join(distDir, shellTemplateFor(distDir)), 'utf8');
  const written = [];
  for (const { address, page, slug } of targets) {
    try {
      const file = path.join(distDir, ...staticFileFor(address).split('/'));
      const exists = existsSync(file);
      // A folder the build already has without an index.html belongs to a public/ asset.
      if (address !== '/' && !exists && existsSync(path.dirname(file))) continue;
      const html = withTags(exists ? await readFile(file, 'utf8') : shell, buildSeoTags({ page, slug, origin, options, app }));
      if (!html) continue;
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, html, 'utf8');
      written.push(address);
    } catch {
      // That address keeps the ordinary shell.
    }
  }
  return written;
}
