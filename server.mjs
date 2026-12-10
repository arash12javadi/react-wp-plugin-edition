// Must come first: it populates process.env before other modules read it at import time.
import './server/env.mjs';
import { createHmac, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { publicConfig, writeConfig } from './server/config.mjs';
import { ensureSiteInstalled, resolveSiteConfig } from './server/autoSetup.mjs';
import { buildEnvString } from './server/installEnv.mjs';
import { databaseUrlFrom, supabaseSecretKeyFrom } from './src/lib/envNames.js';
import { authorizeImageKitUpload, authorizeMediaDelete, deleteFromProvider } from './server/media.mjs';
import { describeDeleteSupport, DEPLOY_CONFIG_KEY, deployHookFrom } from './server/integrationConfig.mjs';
import {
  authorizeCapabilityOnSupabase, authorizePlatformOwner, authorizeSettingsManager, readIntegrationRows, readMediaStorageSettings,
} from './server/integrationSettings.mjs';
import { handleDeploymentRequest, ownsDeploymentPath } from './server/deploymentRoutes.mjs';
import { handleLicenseLinkRequest, ownsLicenseLinkPath } from './server/licenseLinkRoutes.mjs';
import { createSchemaUpdater, handleSchemaUpdateRequest, ownsSchemaUpdatePath } from './server/schemaRoutes.mjs';
import { diskSources } from './server/schemaSources.mjs';
import { renderDocumentInjections, renderEditorInjections } from './server/seo.mjs';
import { htmlTemplateFor, shellTemplateFor, STATIC_SHELL_FILE } from './server/staticPages.mjs';
import { handlePluginRequest, resolveOrigin } from './server/plugins.mjs';
import { authorizePluginManager, deletePluginFolder, listPluginFolders, readActivePluginIds } from './server/pluginFiles.mjs';
import { InstallError, installPlugin, MAX_ZIP_BYTES } from './server/pluginInstaller.mjs';
import { handleAdminRequest } from './server/adminRoutes.mjs';
import { handleUpdateRequest, installedVersion as buildInstalledVersion } from './server/updateRoutes.mjs';
import { centralConfigFrom, centralPlatformConfig, handleCentralUpdateRequest, releasesRouteFrom } from './server/centralUpdates.mjs';
import { platformInstallHandler } from './server/platformInstaller.mjs';
import { handleSecurityRequest } from './server/securityRoutes.mjs';
import { handleIntegrationsRequest, ownsIntegrationPath } from './server/integrationsRoutes.mjs';
import { handleAccountEmailRequest, ownsAccountEmailPath, siteOrigin } from './server/accountEmails.mjs';
import { securityHeaders } from './server/securityHeaders.mjs';
import { publicErrorText } from './server/errorText.mjs';
import { requireClearance } from './server/middleware/antiBot.mjs';
import { clientAddress } from './server/middleware/rateLimiter.mjs';
import { assistAuthMessages, handleAiAssistRequest, ownsAiAssistPath } from './server/aiAssist.mjs';
import { buildRobots, buildSitemap, purgeSitemap } from './server/sitemap.mjs';
import { configureSecuritySettings, refreshSecuritySettings, securitySettings } from './server/middleware/securitySettings.mjs';
import { consumeRateLimit, rateLimitHeaders, rateLimitMessage, rateLimitTier } from './server/middleware/rateLimiter.mjs';
import {
  assetCacheHeaders, htmlCacheHeaders, notModified, pageCacheBody, pageCacheKey, pageCacheLookup,
  pageCachePurge, pageCacheStore,
} from './server/middleware/pageCache.mjs';
import {
  clearAssetCompressionCache, compressedAsset, compressForResponse, compressibleContentType, negotiateEncoding,
} from './server/middleware/compression.mjs';
import { describeDbError, projectRefFromUrl, resolveConnectionString, withClient } from './server/db.mjs';
import { readInstalledState } from './server/installedState.mjs';
import { applySchemaPrivileges } from './server/schemaPrivileges.mjs';
import { recordCoreSchemaApplied } from './server/schemaMigrate.mjs';

const port = Number(process.env.PORT || 3000);
const root = path.resolve('dist');
const schema = await readFile(path.resolve('supabase/schema.sql'), 'utf8');

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

/**
 * Writes a JSON response, compressed when the settings and the request's Accept-Encoding both
 * allow it. `request` is only used for negotiation — every call site already has it in scope, as
 * the handler closure's own parameter.
 */
const json = (request, response, status, value, headers = {}) => {
  const encoding = negotiateEncoding(request.headers['accept-encoding'], securitySettings());
  const { body, contentEncoding } = compressForResponse(JSON.stringify(value), encoding);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    Vary: 'Accept-Encoding',
    'Content-Length': String(Buffer.byteLength(body)),
    ...(contentEncoding ? { 'Content-Encoding': contentEncoding } : {}),
    ...headers,
  });
  response.end(body);
};

/**
 * The site's config for every decision this server makes: `data/react-wp-config.json`, completed by the
 * environment (`server/autoSetup.mjs`).
 *
 * The name is the one the call sites below already used. It used to read the file alone, which is what
 * broke a site configured entirely through `.env.local`: the database was provisioned and the browser,
 * which reads the same `VITE_*` variables, was signed in, while this server resolved no config at all
 * and answered "This site is not installed, so plugins cannot be uploaded". `resolveSiteConfig` is still
 * a single file read per call, so the per-request cost is what it was.
 */
const readConfig = () => resolveSiteConfig();

/**
 * The address this site's pages name (canonical, og:url, the sitemap and robots.txt).
 *
 * `SITE_URL` when it is set: then the Host header is never trusted, and the page cache stores nothing
 * for any other host. Without it, the request's own host — accepted only when it looks like one — with
 * https when the connection (or a trusted proxy) says so; the page cache then keys entries by host, so a
 * forged Host header can only ever affect the answer to that same forged request.
 */
const publicSite = (request) => {
  const requestHost = String(request.headers.host || '').trim().toLowerCase();
  const fixed = siteOrigin(process.env.SITE_URL);
  if (fixed) return { origin: fixed, host: new URL(fixed).host, requestHost, fixed: true };
  const host = /^[a-z0-9.-]+(?::\d{1,5})?$/.test(requestHost) ? requestHost : 'localhost';
  const secure = Boolean(request.socket?.encrypted)
    || ((process.env.TRUST_PROXY || '').trim() === 'true' && String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  return { origin: `${secure ? 'https' : 'http'}://${host}`, host, requestHost, fixed: false };
};

/**
 * The config, read once per request and handed to the security engine. readConfig() is a file read,
 * so this also stops the four or five separate readConfig() calls a single request used to make.
 */
const currentConfig = async () => {
  const config = publicConfig(await readConfig());
  configureSecuritySettings(config);
  return config;
};

/** Automatic database updates after a release (`server/schemaMigrate.mjs`); reads the schemas from this checkout. */
const schemaUpdater = createSchemaUpdater({ sources: diskSources() });

/**
 * The Supabase pair this server authorises with — and the answer when it has none.
 *
 * `server.mjs` authenticates every credentialed route against Supabase, because that is the project the
 * browser is signed in to, so a site with no Supabase project cannot be authorised *here*, whatever its
 * database is. The message says that rather than "not installed": a configured site whose
 * `data/react-wp-config.json` was simply missing — everything set through `.env.local`, which the wizard
 * never writes — was told it was not installed, which sent people to re-run the wizard against a
 * database that had been installed all along, and then to paste SQL by hand. The auto-setup at the bottom
 * of this file is what makes the first half below the normal case.
 */
const siteSupabase = async () => {
  const config = publicConfig(await readConfig());
  if (config?.supabaseUrl && config?.supabasePublishableKey) return { config, error: null };
  return {
    config,
    error: config?.installed
      ? 'This site is installed on a non-Supabase backend, and this server authorises uploads through a Supabase project. Run the universal server instead (npm run start:hono), which speaks every backend.'
      : 'This site is not installed yet: no Supabase project is configured. Run the Setup Wizard, or put VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.',
  };
};


/** Bodies this server reads into memory. Plugin routes take larger ones (packages, uploads). */
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PLUGIN_BODY_BYTES = 40 * 1024 * 1024;

class BodyTooLarge extends Error {
  constructor(limit) {
    super(`The request is larger than ${Math.round(limit / 1024 / 1024)} MB.`);
    this.status = 413;
  }
}

/**
 * Reads the whole request body, refusing (413) once it passes `limit`. A declared Content-Length over the
 * limit is refused before anything is read; a stream that keeps going is cut off at the limit.
 */
const readRawBody = async (request, limit) => {
  if (Number(request.headers['content-length']) > limit) throw new BodyTooLarge(limit);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new BodyTooLarge(limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

const readBody = async (request) => {
  const body = (await readRawBody(request, MAX_JSON_BODY_BYTES)).toString('utf8');
  return body ? JSON.parse(body) : {};
};

/**
 * The saved media configuration, and the credentials built from it, for the routes that issue upload
 * credentials and delete files.
 *
 * Read per request rather than cached: an administrator who saves a new provider expects the next
 * upload to use it, and this is three routes on an admin screen, not the hot path.
 */
const currentMedia = async () => {
  const file = await readConfig();
  return readMediaStorageSettings({
    databaseUrl: file?.databaseUrl,
    dbType: file?.dbType,
    supabaseUrl: file?.supabaseUrl,
    supabaseKey: file?.supabasePublishableKey,
    env: process.env,
  });
};

/**
 * The deploy hook a plugin install on this engine calls, or `''` when none is saved.
 *
 * This engine installs into `plugins/<id>/` on its own disk and asks for a restart, so a rebuild is not
 * how the plugin arrives *here* — but the same install on the host this site is built on needs one, and
 * `VERCEL_DEPLOY_HOOK_URL` was the only way to say so before Settings → Integrations had a Deployments
 * card. Passing the saved row keeps the card's promise on this engine too, and `triggerDeployHook` still
 * falls back to the environment variable when the row is empty.
 *
 * Never throws and never logs the URL: an unreadable row means "no hook", because a plugin that installed
 * fine must not be reported as failed over a credential the administrator can paste again.
 */
const currentDeployHook = async () => {
  try {
    const file = await readConfig();
    const rows = await readIntegrationRows([DEPLOY_CONFIG_KEY], {
      databaseUrl: file?.databaseUrl,
      dbType: file?.dbType,
      supabaseUrl: file?.supabaseUrl,
      supabaseKey: file?.supabasePublishableKey,
      env: process.env,
    });
    return deployHookFrom(rows.settings[DEPLOY_CONFIG_KEY]);
  } catch {
    return '';
  }
};

// Installs the CORE schema only. Plugin tables are installed per plugin from the Plugins screen
// (POST /api/admin/plugins/install-schema), so a site that never enables the shop never gets
// twenty shop_* tables it will not use.
/**
 * Provisions the Supabase project this server installs into: the schema, the site options, the first
 * administrator and — on a persistent host — the config file that says where the database is.
 *
 * `body.saveSettings` decides exactly one thing: whether `data/react-wp-config.json` is written. It
 * comes from the wizard's deployment target (`node` can keep a file, `serverless`/`edge` cannot) and
 * it used to gate the whole block, so a wizard run in serverless mode applied the schema and then
 * skipped the options seed *and* the admin promotion. The new administrator kept the `subscriber`
 * role `handle_new_user` gives every sign-up, and the answer was a bare `{ success: true }` with no
 * `env`, so Step 5 had no credentials to show. The universal server (`src/server/index.ts`) has
 * always separated the two; this is the same split, and the doc comment there says the same thing.
 *
 * The answer is the block Step 5 renders: the mode, the `.env` a read-only host needs, and the
 * administrator's *actual* role afterwards — reported, never assumed, so a promotion that matched no
 * account becomes a visible warning instead of a silent downgrade discovered in the database later.
 */
const install = async (body) => {
  // The project reference comes from the URL the wizard sent, exactly as `testDatabase` above does it.
  // Without this the password path looked only at `data/react-wp-config.json`, which a fresh install
  // does not have yet — so Step 3's "Test Connection" passed and Step 5 answered "A database password
  // was sent, but this site's Supabase project reference could not be worked out from its URL".
  const resolved = resolveConnectionString(
    { ...body, projectRef: body.projectRef || projectRefFromUrl(body.supabaseUrl) },
    await readConfig(),
  );
  if (!resolved.ok) throw new Error(resolved.error);
  const siteTitle = String(body.siteTitle || '').trim();
  const adminEmail = String(body.adminEmail || '').trim();
  const requestedAdminId = String(body.adminUserId || '').trim();
  const adminUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedAdminId)
    ? requestedAdminId
    : null;
  if (!adminEmail) throw new Error('The administrator email address is required.');
  if (body.saveSettings && !siteTitle) throw new Error('The site title is required.');
  // A running site's saved configuration is never rewritten from here: anyone can reach this route, and an
  // empty Supabase project of their own would otherwise become the project this site serves.
  const running = await readConfig();
  const sameProject = (a, b) => String(a || '').trim().replace(/\/+$/, '').toLowerCase() === String(b || '').trim().replace(/\/+$/, '').toLowerCase();
  if (body.saveSettings && running?.installed === true && running.supabaseUrl && !sameProject(running.supabaseUrl, body.supabaseUrl)) {
    throw Object.assign(new Error('This server already runs an installed site, so the installer cannot change which project it uses. Edit data/react-wp-config.json on the server and restart instead.'), { status: 409 });
  }

  let locked = false;
  const result = await withClient(resolved.url, async (client) => {
    // Locked once provisioned, exactly like the universal installer (src/server/index.ts): a second run
    // would promote whichever account the request names. A factory reset drops `public` (and this
    // option with it), which is what re-opens the wizard.
    // Two statements, never one `case` guard: Postgres resolves `public.options` before the guard runs, so
    // a single statement throws on an empty project (server/installedState.mjs).
    if ((await readInstalledState(client)).installed) {
      locked = true;
      return null;
    }
    await client.query(schema);
    // Immediately after the DDL, before anything reads the site back: `anon` needs a grant on
    // `public.options` for the homepage to load at all. The schema's own `Privileges` section does
    // this too; running it here as well is what makes a checkout whose file predates that section
    // install a working site. server/schemaPrivileges.mjs explains the failure it prevents — the
    // `permission denied for table options (42501)` that shows the Setup Wizard on a provisioned site.
    await applySchemaPrivileges(client);
    // The installer just applied this exact schema: record it, so the first admin visit does not re-run it.
    await recordCoreSchemaApplied(client, schema).catch(() => false);
    await client.query(
      `insert into public.options (option_name, option_value)
       values ($1, $2), ($3, $4), ($5, $6)
       on conflict (option_name) do update set option_value = excluded.option_value`,
      ['site_title', siteTitle || 'My React-WP Site', 'admin_email', adminEmail, 'installed', 'true'],
    );
    const admin = await promoteAdmin(client, { adminUserId, adminEmail });
    if (body.saveSettings) {
      await writeConfig({
        installed: true,
        supabaseUrl: body.supabaseUrl,
        supabasePublishableKey: body.supabasePublishableKey,
      });
    }
    return {
      success: true,
      mode: body.saveSettings ? 'persistent' : 'serverless',
      installed: true,
      // This server installs the Supabase schema and nothing else (`auth.users`, RLS, PostgREST are
      // what the browser it serves reads through), so the block says Supabase whichever label the
      // wizard used for the connection: "Supabase" and "self-hosted Postgres" reach the same project.
      env: buildEnvString({
        dbType: 'supabase',
        supabaseUrl: body.supabaseUrl,
        supabasePublishableKey: body.supabasePublishableKey,
      }),
      admin,
    };
  }).catch((error) => {
    // Driver errors quote the connection string, password included, and Step 5 shows this text as it
    // is. `describeDbError` is the one place that strips it (server/db.mjs) and turns the common ones
    // — a rejected password above all — into the sentence that says which password it means.
    throw new Error(describeDbError(error, resolved.url));
  });
  if (locked) {
    throw Object.assign(new Error('This site is already installed. The installer is locked. To start over, use Settings → Advanced → Reset Website.'), { status: 409 });
  }
  return result;
};

/**
 * Promotes the wizard's account to administrator and reports what the row actually says afterwards.
 *
 * The account itself is created in Supabase Auth by the browser (`supabase.auth.signUp`), because
 * `handle_new_user` refuses the administrator role on purpose — accepting one from a sign-up payload
 * would restore the escalation path `public.profiles` exists to close — so this direct connection is
 * the only thing that can promote it. The INSERT covers a project whose trigger did not exist yet
 * when the account was made, the UPDATE covers the `subscriber` row the trigger does create, and
 * `returning` means "no rows" can no longer be mistaken for success: Step 5 warns about the account
 * it could not find instead of the subscriber role being discovered in the database later.
 *
 * Matching is by email first, because that is what identifies an administrator, with the id the
 * browser got back from `signUp` as a second way in for a stored address that differs in case.
 */
const promoteAdmin = async (client, { adminUserId, adminEmail }) => {
  const hasAuthUsers = await client.query(`select to_regclass('auth.users') is not null as present`);
  if (hasAuthUsers.rows?.[0]?.present !== true) {
    return { email: adminEmail, role: null, warning: 'This database has no Supabase auth schema, so there is no account to promote.' };
  }
  const result = await client.query(
    `insert into public.profiles (id, email, display_name, role)
     select u.id, u.email, coalesce(u.raw_user_meta_data ->> 'display_name', 'Administrator'), 'administrator'
     from auth.users u
     where lower(u.email) = lower($2) or ($1::uuid is not null and u.id = $1::uuid)
     on conflict (id) do update set role = 'administrator'
     returning id, email, role`,
    [adminUserId, adminEmail],
  );
  const row = result.rows?.[0];
  if (row) return { id: row.id, email: row.email, role: row.role };
  return {
    email: adminEmail,
    role: null,
    warning: `Supabase Auth has no account for ${adminEmail}, so nothing was promoted. Create that account (or sign up with it), then run this step again.`,
  };
};


/**
 * Renders index.html for a path: the SEO block, the Theme Editor's CSS and code, the tracking
 * scripts and the injected site config. Split out of serveFile so the page cache has something to
 * store and to re-run — the cache holds the string this returns.
 */
const renderIndex = async (request, filePath, seoPath, config) => {
  const html = await readFile(filePath, 'utf8');
  // Tracking scripts stay off the admin and the full-screen page builder.
  const isAdmin = seoPath.replace(/\/+$/, '') === '/admin';
  const isEditor = isAdmin || seoPath.startsWith('/builder/');
  const { origin } = publicSite(request);
  const { head, bodyStart, headEnd = '', bodyEnd = '' } = isEditor
    ? await renderEditorInjections(config)
    : await renderDocumentInjections(seoPath, origin, config);
  // The injected block carries its own <title>; leaving the placeholder one in place
  // would win, because browsers honour the first title in the document.
  // Function replacements throughout, so "$&" or "$1" in a script or title is not treated
  // as a replacement pattern.
  // Theme Editor output goes in first, while index.html still has exactly one </head> and one
  // </body> (a pasted script can contain those strings): CSS after the app's stylesheet link,
  // so it wins at equal specificity, and footer scripts last in <body>.
  const themed = html
    .replace(/<\/head>/i, () => (headEnd ? `  ${headEnd}\n  </head>` : '</head>'))
    .replace(/<\/body>/i, () => (bodyEnd ? `  ${bodyEnd}\n  </body>` : '</body>'));
  let withSeo = (head.includes('<title>') ? themed.replace(/\s*<title>.*?<\/title>/i, '') : themed)
    .replace('<!--rwp-seo-->', () => head);
  // Anchored to </head> so a "<body" inside a <head> script is not mistaken for the real tag.
  if (bodyStart) withSeo = withSeo.replace(/<\/head>\s*<body[^>]*>/i, (tag) => `${tag}\n    ${bodyStart}`);
  // The live config, over whatever the build baked in. The literal `=null;` marker is the usual case,
  // but a build can also have written a real object (`vite.config.js` resolves the same config the
  // environment describes), and the config this process reads is the one that must win there too — it is
  // how Step 5 → Dashboard works with no rebuild. `src/server/adapters/node.ts` replaces both shapes the
  // same way; if you change one, change the other.
  const injected = `window.__REACT_WP_CONFIG__=${JSON.stringify(config)};`;
  if (withSeo.includes('window.__REACT_WP_CONFIG__=null;')) {
    return withSeo.replace('window.__REACT_WP_CONFIG__=null;', () => injected);
  }
  return withSeo.replace(/window\.__REACT_WP_CONFIG__=[^;]*;/, () => injected);
};

/**
 * Serves a file from dist/, with the page cache in front of index.html.
 *
 * A cache hit skips renderIndex entirely — that is three or four PostgREST round trips per page
 * view. A stale hit is served immediately and re-rendered after the response has been flushed
 * (`stale-while-revalidate`), so a page falling out of its TTL never makes a visitor wait.
 */
const serveFile = async (request, response, pathname, seoPath = pathname, url = null, config = null, template = null) => {
  // `template` is a page's HTML file (server/staticPages.mjs: a static page's snapshot, or the app shell).
  // `/admin` always gets the shell: index.html is the homepage's snapshot when the homepage is static.
  const relative = template || (pathname === '/' ? 'index.html' : pathname === '/admin' ? shellTemplateFor(root) : pathname.slice(1));
  const filePath = path.resolve(root, relative);
  if (!filePath.startsWith(`${root}${path.sep}`)) return false;
  try {
    await access(filePath);
    // A static page's folder (dist/about/) is not a file to stream: the SPA fallback renders its index.html.
    if (!template && !(await stat(filePath)).isFile()) return false;
    const settings = securitySettings();
    if (template || relative === 'index.html' || relative === STATIC_SHELL_FILE) {
      const resolvedConfig = config ?? await currentConfig();
      const cacheable = url ? pageCacheKey(request, url, settings, publicSite(request)) : { cacheable: false, reason: 'no-url' };
      const lookup = cacheable.cacheable ? pageCacheLookup(cacheable.key, settings) : { state: 'off' };

      // Negotiated once per request. A cache entry was compressed (or not) according to the
      // setting at *store* time; this only decides which of what is already there to send.
      const encoding = negotiateEncoding(request.headers['accept-encoding'], settings);

      if (lookup.state === 'fresh' || lookup.state === 'stale') {
        const { entry } = lookup;
        const picked = pageCacheBody(entry, encoding);
        const headers = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': htmlCacheHeaders(settings, true),
          Vary: 'Accept-Encoding',
          ETag: entry.etag,
          'X-RWP-Cache': lookup.state === 'fresh' ? 'HIT' : 'STALE',
          Age: String(Math.floor(lookup.age / 1000)),
          ...(picked.contentEncoding ? { 'Content-Encoding': picked.contentEncoding } : {}),
        };
        // ETag identifies the content, not the encoding, so a 304 decision never depends on which
        // representation (br/gzip/raw) happens to be picked — the spec's own rule for a weak ETag.
        if (notModified(request, entry.etag)) {
          response.writeHead(304, headers);
          response.end();
        } else {
          response.writeHead(200, { ...headers, 'Content-Length': String(Buffer.byteLength(picked.body)) });
          response.end(picked.body);
        }
        if (lookup.state === 'stale') {
          // After the response, and swallowed: a failed background render must leave the stale
          // entry in place rather than crashing the process on an unhandled rejection.
          renderIndex(request, filePath, seoPath, resolvedConfig)
            .then((fresh) => pageCacheStore(cacheable.key, fresh, { compress: settings.cache_enable_compression }))
            .catch((error) => console.error(`Background re-render of ${cacheable.key} failed:`, error));
        }
        return true;
      }

      const body = await renderIndex(request, filePath, seoPath, resolvedConfig);
      const entry = cacheable.cacheable ? pageCacheStore(cacheable.key, body, { compress: settings.cache_enable_compression }) : null;
      // A cached MISS already has its compressed copies from pageCacheStore; an uncacheable
      // (BYPASS) render compresses this one response on the fly — there is nothing to store it in.
      const picked = entry ? pageCacheBody(entry, encoding) : compressForResponse(body, encoding);
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': htmlCacheHeaders(settings, Boolean(entry)),
        Vary: 'Accept-Encoding',
        'Content-Length': String(Buffer.byteLength(picked.body)),
        ...(entry ? { ETag: entry.etag } : {}),
        ...(picked.contentEncoding ? { 'Content-Encoding': picked.contentEncoding } : {}),
        'X-RWP-Cache': entry ? 'MISS' : `BYPASS:${cacheable.reason || 'uncacheable'}`,
      });
      response.end(picked.body);
    } else {
      const contentType = contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      const compressible = compressibleContentType(contentType);
      const headers = {
        'Content-Type': contentType,
        'Cache-Control': assetCacheHeaders(pathname, settings),
        // Present whenever compression is even a possibility for this content type, so a proxy or
        // browser cache between here and the visitor varies its own cache on the header correctly —
        // not only on the requests where this particular caller happened to accept it.
        ...(compressible && settings.cache_enable_compression ? { Vary: 'Accept-Encoding' } : {}),
      };
      const encoding = compressible ? negotiateEncoding(request.headers['accept-encoding'], settings) : null;
      // Cached by pathname after the first request (compression.mjs): every asset here is
      // Vite-fingerprinted or otherwise static for the life of this process, so compressing it
      // once and reusing the bytes is correct, not just an optimisation.
      const compressed = encoding ? await compressedAsset(pathname, filePath, contentType, encoding) : null;
      if (compressed) {
        response.writeHead(200, { ...headers, 'Content-Encoding': encoding, 'Content-Length': String(compressed.length) });
        response.end(compressed);
      } else {
        response.writeHead(200, headers);
        createReadStream(filePath).pipe(response);
      }
    }
    return true;
  } catch (error) {
    // "There is no such file" is the ordinary case and returns false so the caller can fall back
    // to the SPA. Anything else is a bug in the render, and swallowing it silently is how a
    // request ends up hanging with nothing written to it and nothing in the log.
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
};

/**
 * The Setup Wizard's Step 3 probe, in this classic server's own vocabulary.
 *
 * This server installs into PostgreSQL — a Supabase project, or any Postgres the wizard's connection
 * string or its discrete host/port/database/user/password fields describe — so that is the only
 * backend it can honestly test. MySQL, SQLite and LibSQL live in the universal server
 * (`npm run start:hono`, Vercel, Cloudflare), so they get a pointer at it instead of a probe that
 * could never succeed here and would hide the real reason.
 *
 * The whole probe is bounded, and every failure becomes a readable JSON message: this is the
 * endpoint whose unhandled rejections used to surface as an opaque platform 500.
 */
const DB_PROBE_TIMEOUT_MS = 5000;

/** Rejects with `message` unless `promise` settles inside the probe's budget. */
const withinProbeBudget = (promise, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), DB_PROBE_TIMEOUT_MS);
  promise.then(
    (value) => { clearTimeout(timer); resolve(value); },
    (error) => { clearTimeout(timer); reject(error); },
  );
});

/** `select 1`'s stronger cousin: a real session, so the answer is the one `install()` will need. */
const probePostgres = (connectionString) => withClient(connectionString, async (client) => {
  const result = await client.query('select version() as version, current_database() as database');
  const row = result?.rows?.[0];
  if (!row) throw new Error('The database answered the probe without a result.');
  return `Connected to ${row.database} on ${String(row.version).split(' ').slice(0, 2).join(' ')}.`;
});

/**
 * Confirms a Supabase project answers for its own publishable key. Checked before the Postgres
 * probe because a wrong key is the more common mistake, and the message should say which is wrong.
 */
const probeSupabaseKey = async (supabaseUrl, publishableKey) => {
  const base = String(supabaseUrl).trim().replace(/\/+$/, '');
  const response = await fetch(`${base}/auth/v1/settings`, {
    headers: publishableKey ? { apikey: String(publishableKey).trim() } : {},
    signal: AbortSignal.timeout(DB_PROBE_TIMEOUT_MS),
  }).catch((error) => {
    throw new Error(`The Supabase project could not be reached at ${base}: ${error instanceof Error ? error.message : String(error)}`);
  });
  if (!response.ok) {
    throw new Error(`The Supabase project at ${base} answered ${response.status} for its auth settings, so the Project URL or the publishable key is wrong.`);
  }
};

/** The wizard's credentials as one Postgres connection string, or `{ status, error }` if they cannot. */
const wizardConnectionString = (body, config) => {
  const supplied = [body.connectionString, body.databaseUrl].find((value) => typeof value === 'string' && value.trim());
  if (supplied) return supplied.trim();
  // The wizard's "fields" mode: no connection string, just the pieces.
  if (typeof body.host === 'string' && body.host.trim() && typeof body.user === 'string' && body.user.trim()) {
    const password = typeof body.password === 'string' ? body.password : '';
    const port = String(body.port || '').trim() || '5432';
    const database = String(body.database || '').trim() || 'postgres';
    return `postgres://${encodeURIComponent(body.user.trim())}:${encodeURIComponent(password)}@${body.host.trim()}:${port}/${database}`;
  }
  const resolved = resolveConnectionString(
    { ...body, projectRef: body.projectRef || projectRefFromUrl(body.supabaseUrl) },
    config,
  );
  return resolved.ok ? resolved.url : { status: resolved.status || 400, error: resolved.error };
};

/** Answers `POST /api/install/test-db` and `POST /api/install/check` with `{ status, body }`. */
const testDatabase = async (body) => {
  const dbType = String(body.dbType || 'supabase').toLowerCase();
  const failed = (message, status = 400) => ({ status, body: { success: false, ok: false, error: message, message } });
  if (dbType !== 'supabase' && dbType !== 'postgres') {
    return failed(`This server installs into PostgreSQL or Supabase, so it cannot test "${dbType}". Run the universal server for that backend (npm run start:hono), or deploy to Vercel or Cloudflare.`);
  }
  const connection = wizardConnectionString(body, await readConfig());
  if (typeof connection !== 'string') return failed(connection.error, connection.status);
  try {
    if (dbType === 'supabase' && body.supabaseUrl) await probeSupabaseKey(body.supabaseUrl, body.supabasePublishableKey);
    const message = await withinProbeBudget(
      probePostgres(connection),
      `The database did not respond within ${DB_PROBE_TIMEOUT_MS / 1000} seconds. Check that the host and port are reachable from this machine.`,
    );
    return { status: 200, body: { success: true, ok: true, message } };
  } catch (error) {
    // describeDbError strips the password out of driver messages, which quote the whole URL.
    return failed(describeDbError(error, connection));
  }
};

/** GET /api/health — probes the installed backend. Bounded, and always JSON. */
const reportHealth = async () => {
  const config = await readConfig();
  const dbType = config?.dbType || 'supabase';
  const resolved = resolveConnectionString({}, config);
  if (!resolved.ok) {
    return { status: 503, body: { success: false, ok: false, dbType, error: resolved.error, message: resolved.error } };
  }
  try {
    const message = await withinProbeBudget(
      probePostgres(resolved.url),
      `The database did not respond within ${DB_PROBE_TIMEOUT_MS / 1000} seconds.`,
    );
    return { status: 200, body: { success: true, ok: true, dbType, message } };
  } catch (error) {
    const detail = describeDbError(error, resolved.url);
    return { status: 503, body: { success: false, ok: false, dbType, error: detail, message: detail } };
  }
};

const server = http.createServer(async (request, response) => {
  // On every answer, set before any route writes its own (writeHead merges them).
  const secureRequest = publicSite(request).origin.startsWith('https:');
  for (const [name, value] of Object.entries(securityHeaders({ secure: secureRequest }))) response.setHeader(name, value);
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

    // Rate limiting comes before everything else that costs anything: before the body is read,
    // before Supabase is called, before a file is touched. A limiter that runs after the work it
    // is meant to prevent is decoration. Static files and page views are not counted — they are
    // what the page cache and the CDN headers are for, and counting them would throttle a visitor
    // for loading their own page's assets.
    if (url.pathname.startsWith('/api/')) {
      const tier = rateLimitTier(url.pathname, request.method);
      const decision = consumeRateLimit(request, tier, securitySettings());
      if (!decision.allowed) {
        json(request, response, 429, { error: rateLimitMessage(decision) }, rateLimitHeaders(decision));
        return;
      }
      // When the limiter is switched off in Settings → Security there is no budget to report, so
      // the headers would be a lie either way ("0 of 0"). Omitted rather than faked.
      if (!decision.disabled) {
        response.setHeader('X-RateLimit-Limit', String(decision.limit));
        response.setHeader('X-RateLimit-Remaining', String(decision.remaining));
      }
    }

    // The security engine's own endpoints. Returns null for anything it does not own.
    if (url.pathname.startsWith('/api/security/')) {
      const result = await handleSecurityRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: await currentConfig(),
        request,
      });
      // Unlike the plugin routes, an unknown /api/security/ path is a mistake, not something a
      // plugin might own — answering 404 beats falling through to the SPA and returning HTML.
      json(request, response, result ? result.status : 404, result ? result.body : { error: `No security endpoint at ${url.pathname}.` }, result?.headers || {});
      return;
    }

    // Settings → Integrations: the status the screen asks for on mount, and the three credential probes
    // it spends a saved value on (AI, email, and the deploy hook a plugin upload will call). Handled by
    // the shared module, so this server and the Hono app answer with the very same routes.
    if (ownsIntegrationPath(url.pathname)) {
      // Every credential these routes use is in `system_settings`, so the runtime config (for the
      // connection the reader needs) and the environment (for that connection's optional overrides) go
      // with the request. `authorize` is what the three POSTs check the caller with.
      const siteConfig = await currentConfig();
      const file = await readConfig();
      const result = await handleIntegrationsRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        storage: siteConfig?.storage,
        config: {
          ...siteConfig,
          dbType: file?.dbType || siteConfig?.dbType,
          databaseUrl: file?.databaseUrl,
        },
        env: process.env,
        authorize: (token) => authorizeSettingsManager(
          siteConfig?.supabaseUrl,
          siteConfig?.supabasePublishableKey,
          token,
        ),
      });
      if (!result) {
        // ownsIntegrationPath() already said this exact path is ours, so a null here means the method
        // is wrong, not that the route is missing — 405 with Allow beats a 404 that hides the mistake.
        const allowed = request.method === 'POST' ? 'GET' : 'POST';
        json(request, response, 405, { success: false, ok: false, error: `Only ${allowed} is supported at ${url.pathname}.` }, { Allow: allowed });
        return;
      }
      json(request, response, result.status, result.body);
      return;
    }

    // Settings → Emails: account emails the site sends itself (registration confirmation, password reset),
    // their readiness and a test send. Shared with the Hono app (`src/server/accountEmails.ts`).
    if (ownsAccountEmailPath(url.pathname)) {
      const siteConfig = await currentConfig();
      const file = await readConfig();
      const result = await handleAccountEmailRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: { ...siteConfig, dbType: file?.dbType || siteConfig?.dbType, databaseUrl: file?.databaseUrl },
        env: process.env,
        authorize: (token) => authorizeSettingsManager(siteConfig?.supabaseUrl, siteConfig?.supabasePublishableKey, token),
        guard: (form, ticket) => requireClearance(request, form, securitySettings(), ticket),
        clientKey: createHmac('sha256', 'rwp-account-emails').update(String(clientAddress(request))).digest('hex').slice(0, 24),
      });
      if (!result) {
        json(request, response, 405, { success: false, ok: false, error: `That method is not supported at ${url.pathname}.` });
        return;
      }
      json(request, response, result.status, result.body, result.headers || {});
      return;
    }

    // Settings → Integrations → GitHub & Vercel: the client's own repository and Vercel project, deployment
    // status, and Git-based core updates. Shared with the Hono app (`src/server/deployment.ts`). Every route
    // needs the platform owner, and nothing here talks to react-wp.com.
    if (ownsDeploymentPath(url.pathname)) {
      const siteConfig = await currentConfig();
      const file = await readConfig();
      const result = await handleDeploymentRequest({
        method: request.method,
        pathname: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: { ...siteConfig, dbType: file?.dbType || siteConfig?.dbType },
        siteConfig: { ...siteConfig, ...(file || {}) },
        env: process.env,
        installedVersion: buildInstalledVersion,
        authorize: (token) => authorizePlatformOwner(siteConfig?.supabaseUrl, siteConfig?.supabasePublishableKey, token),
      });
      json(request, response, result.status, result.body);
      return;
    }

    // Dashboard → Updates → Database: automatic, guarded database updates after a release
    // (`server/schemaMigrate.mjs`). Shared with the Hono app (`src/server/schemaUpdate.ts`); platform owner only.
    if (ownsSchemaUpdatePath(url.pathname)) {
      const siteConfig = await currentConfig();
      const result = await handleSchemaUpdateRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: siteConfig,
        env: process.env,
        updater: schemaUpdater,
        authorize: (token) => authorizePlatformOwner(siteConfig?.supabaseUrl, siteConfig?.supabasePublishableKey, token),
      });
      json(request, response, result.status, result.body);
      return;
    }

    // Plugins → "Connect to react-wp.com": this site fetches its licence keys from the account that bought
    // them. Shared with the Hono app (`src/server/licenseLink.ts`); every route needs the platform owner.
    if (ownsLicenseLinkPath(url.pathname)) {
      const siteConfig = await currentConfig();
      const file = await readConfig();
      const result = await handleLicenseLinkRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: { ...siteConfig, dbType: file?.dbType || siteConfig?.dbType },
        siteUrl: resolveOrigin(request.headers),
        env: process.env,
        authorize: (token) => authorizePlatformOwner(siteConfig?.supabaseUrl, siteConfig?.supabasePublishableKey, token),
      });
      json(request, response, result.status, result.body);
      return;
    }

    // The editor's AI assistant: whether it can run, and on which provider's account (GET), and the one
    // rewrite it performs on a selection (POST). Shared with the Hono app through `server/aiAssist.mjs`,
    // so the prompt, the allowlist an answer is cleaned with, the rate limit and the sentences a refusal
    // uses are the same on both hosts.
    if (ownsAiAssistPath(url.pathname)) {
      // The key lives in `system_settings` under Settings → Integrations, so the runtime config (for the
      // connection the shared reader needs) and the environment (for that connection's overrides) go with
      // the request, exactly as they do for the integrations routes above.
      const siteConfig = await currentConfig();
      const file = await readConfig();
      const result = await handleAiAssistRequest({
        method: request.method,
        pathname: url.pathname,
        headers: request.headers,
        body: request.method === 'POST' ? await readBody(request).catch(() => ({})) : {},
        config: {
          ...siteConfig,
          dbType: file?.dbType || siteConfig?.dbType,
          databaseUrl: file?.databaseUrl,
        },
        env: process.env,
        // The POST spends the site's key on the caller's behalf, so the caller is checked first — against
        // the capability the shared module names (`edit_posts`: writing a draft is not administering the
        // site), with the assistant's own wording. No `readSetting` is passed: this server reaches
        // `system_settings` itself through the connection above, and the shared module only needs that
        // adapter on a host that has no database client of its own.
        authorize: (token, capability) => authorizeCapabilityOnSupabase(
          siteConfig?.supabaseUrl,
          siteConfig?.supabasePublishableKey,
          token,
          capability,
          assistAuthMessages,
        ),
      });
      if (!result) {
        // Same reasoning as the integrations block: the path is ours, so a null means the verb is wrong.
        // Both verbs are the assistant's — the status read and the one generation — so both are named.
        json(request, response, 405, { success: false, ok: false, error: `Only GET and POST are supported at ${url.pathname}.` }, { Allow: 'GET, POST' });
        return;
      }
      json(request, response, result.status, result.body);
      return;
    }

    // The native SEO routes. Both are public and both are generated, so they sit in front of the
    // SPA fallback — otherwise /sitemap.xml would serve index.html and a crawler would parse the
    // app shell as a sitemap.
    if (url.pathname === '/sitemap.xml' && request.method === 'GET') {
      const config = await currentConfig();
      if (!securitySettings().sitemap_enabled) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end('The sitemap is switched off for this site (Settings → Security → SEO & indexing).\n');
        return;
      }
      const xml = await buildSitemap(publicSite(request).origin, config);
      const xmlEncoding = negotiateEncoding(request.headers['accept-encoding'], securitySettings());
      const xmlSent = compressForResponse(xml, xmlEncoding);
      response.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': `public, max-age=${securitySettings().cache_ttl_seconds}`,
        Vary: 'Accept-Encoding',
        'Content-Length': String(Buffer.byteLength(xmlSent.body)),
        ...(xmlSent.contentEncoding ? { 'Content-Encoding': xmlSent.contentEncoding } : {}),
      });
      response.end(xmlSent.body);
      return;
    }
    if (url.pathname === '/robots.txt' && request.method === 'GET') {
      await currentConfig();
      const robotsEncoding = negotiateEncoding(request.headers['accept-encoding'], securitySettings());
      const robotsSent = compressForResponse(buildRobots(publicSite(request).origin), robotsEncoding);
      response.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        Vary: 'Accept-Encoding',
        'Content-Length': String(Buffer.byteLength(robotsSent.body)),
        ...(robotsSent.contentEncoding ? { 'Content-Encoding': robotsSent.contentEncoding } : {}),
      });
      response.end(robotsSent.body);
      return;
    }

    if (url.pathname === '/api/site-config.js' && request.method === 'GET') {
      const config = publicConfig(await readConfig());
      response.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(`window.__REACT_WP_CONFIG__=${JSON.stringify(config)};`);
      return;
    }
    if (url.pathname === '/api/imagekit-auth' && request.method === 'GET') {
      // The private key is stored under Settings → Integrations, and read here from the database: the
      // server no longer needs it in its environment, so rotating it does not mean a restart.
      const media = await currentMedia();
      if (!media.credentials.imagekit.privateKey) {
        json(request, response, 501, {
          error: media.readable
            ? 'ImageKit is not configured: save the URL endpoint, public key and private key under Settings → Integrations, on the Media & storage card.'
            : `ImageKit cannot be used on this server: ${media.error}`,
        });
        return;
      }
      const privateKey = media.credentials.imagekit.privateKey;
      const { config, error } = await siteSupabase();
      if (error) {
        json(request, response, 501, { error });
        return;
      }
      // Previously anyone could fetch upload credentials; now only uploaders within quota can.
      const auth = await authorizeImageKitUpload(
        config.supabaseUrl,
        config.supabasePublishableKey,
        (request.headers.authorization || '').replace(/^Bearer\s+/i, ''),
        url.searchParams.get('bytes'),
      );
      if (!auth.ok) {
        json(request, response, auth.status, { error: auth.error });
        return;
      }
      const token = randomUUID();
      const expire = Math.floor(Date.now() / 1000) + 600;
      const signature = createHmac('sha1', privateKey).update(token + expire).digest('hex');
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ token, expire, signature }));
      return;
    }
    if (url.pathname === '/api/media-delete' && request.method === 'POST') {
      const { config, error } = await siteSupabase();
      if (error) {
        json(request, response, 501, { error });
        return;
      }
      const token = (request.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const body = await readBody(request);
      const auth = await authorizeMediaDelete(config.supabaseUrl, config.supabasePublishableKey, token, body.id);
      if (!auth.ok) {
        json(request, response, auth.status, { error: auth.error });
        return;
      }
      const result = await deleteFromProvider(
        auth.item.provider,
        auth.item.provider_file_id,
        auth.item.url,
        (await currentMedia()).credentials,
      );
      if (!result.ok) {
        json(request, response, result.status, { error: result.error });
        return;
      }
      json(request, response, 200, { success: true, skipped: Boolean(result.skipped) });
      return;
    }
    // The platform's public release API: `GET /api/releases`, `/api/releases/<tag>` and
    // `/api/releases/<tag>/download`. It answers `null` on a site that is not the platform, which falls
    // through to the ordinary 404 below.
    if (releasesRouteFrom(url.pathname)) {
      const centralFile = await readConfig();
      const releases = await handleCentralUpdateRequest({
        method: request.method,
        pathname: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: request.headers,
        env: process.env,
        origin: publicSite(request).origin,
        config: await centralPlatformConfig({
          env: process.env,
          readOptions: {
            databaseUrl: centralFile?.databaseUrl,
            dbType: centralFile?.dbType,
            supabaseUrl: centralFile?.supabaseUrl,
            supabaseKey: centralFile?.supabasePublishableKey,
            env: process.env,
          },
        }),
      });
      if (releases) {
        if (releases.headers && releases.body instanceof Uint8Array) {
          response.writeHead(releases.status, releases.headers);
          response.end(releases.body);
          return;
        }
        json(request, response, releases.status, releases.body, releases.headers || {});
        return;
      }
    }
    // The platform's update API: `POST /api/v1/updates/check`, the `/api/admin/updates/check` alias
    // older clients ask for, `POST /api/v1/updates/apply` for a managed site's one-click update, and
    // `POST /api/v1/updates/install`, which redeploys a site this platform provisioned.
    //
    // The `/api/v1` paths are ours to answer on every deployment, because the repository a platform
    // publishes from may live in its own rows rather than in the environment (`centralPlatformConfig`);
    // `handleCentralUpdateRequest` answers `null` for a site that is not the platform, which is the
    // fall-through this had before. The `/api/admin` alias is taken only when the environment declares this
    // deployment the platform, because on a customer's site that path is its own dashboard's check — and
    // the body is read after the decision for the same reason: consuming it here would leave that route
    // with an empty body.
    //
    // On a platform that path is *both* things: the alias one of its sites may ask, and the path its own
    // Updates screen posts to. `handleCentralUpdateRequest` hands the screen's request back as `null`
    // (`isDashboardAliasCheck`, because it names no installed version), so the body it already parsed is
    // kept and given to `handleUpdateRequest` below — a request body can only be read once.
    let centralBody = null;
    if (url.pathname === '/api/v1/updates/check' || url.pathname === '/api/admin/updates/check' || url.pathname === '/api/v1/updates/apply' || url.pathname === '/api/v1/updates/install') {
      const centralAlias = url.pathname === '/api/admin/updates/check';
      if (!centralAlias || centralConfigFrom(process.env).enabled) {
        const centralFile = await readConfig();
        if (request.method === 'POST') centralBody = await readBody(request).catch(() => ({}));
        const central = await handleCentralUpdateRequest({
          method: request.method,
          pathname: url.pathname,
          headers: request.headers,
          body: centralBody ?? {},
          env: process.env,
          // Only `install` uses this, and only on a platform: it is the seam to the installer plugin, which
          // spends `RWP_VERCEL_TOKEN` on the project the tracker recorded for the site that asked.
          install: platformInstallHandler({
            env: process.env,
            supabase: {
              url: centralFile?.supabaseUrl,
              publishableKey: centralFile?.supabasePublishableKey,
              secretKey: centralFile?.supabaseServiceRoleKey || supabaseSecretKeyFrom(process.env),
            },
          }),
          config: await centralPlatformConfig({
            env: process.env,
            readOptions: {
              databaseUrl: centralFile?.databaseUrl,
              dbType: centralFile?.dbType,
              supabaseUrl: centralFile?.supabaseUrl,
              supabaseKey: centralFile?.supabasePublishableKey,
              env: process.env,
            },
          }),
        });
        if (central) {
          // A managed update answers with the release package's bytes; every other answer is JSON.
          if (central.headers && central.body instanceof Uint8Array) {
            response.writeHead(central.status, central.headers);
            response.end(central.body);
            return;
          }
          json(request, response, central.status, central.body);
          return;
        }
      }
    }
    // Per-plugin schema install, plugin uninstall and the site reset. Returns null for anything
    // it does not own (including /api/admin/plugins/upload below), so this can sit first.
    if (url.pathname.startsWith('/api/admin/')) {
      const file = await readConfig();
      const admin = {
        method: request.method,
        pathname: url.pathname,
        query: Object.fromEntries(url.searchParams),
        headers: request.headers,
        body: request.method === 'POST' && url.pathname !== '/api/admin/plugins/upload'
          ? (centralBody ?? await readBody(request).catch(() => ({})))
          : {},
        config: publicConfig(file),
      };
      // Settings → Updates first: it owns /api/admin/updates and /api/admin/system/update*, and
      // returns null for everything else, so the two handlers chain instead of competing.
      //
      // The update token is in `system_settings`, which this server reads with a real connection —
      // the publishable key cannot see it (RLS says only a signed-in administrator may read that
      // table). Hence `readOptions`, built here from the config file exactly as `currentDeployHook`
      // and `currentMedia` build it, rather than inside the route module.
      const adminResult = (await handleUpdateRequest({
        ...admin,
        readOptions: {
          databaseUrl: file?.databaseUrl,
          dbType: file?.dbType,
          supabaseUrl: file?.supabaseUrl,
          supabaseKey: file?.supabasePublishableKey,
          env: process.env,
        },
        readDeployHook: () => currentDeployHook(),
      })) || (await handleAdminRequest(admin));
      if (adminResult) {
        json(request, response, adminResult.status, adminResult.body);
        return;
      }
    }
    if (url.pathname === '/api/admin/plugins/upload') {
      if (request.method !== 'POST') {
        json(request, response, 405, { error: 'Method not allowed' });
        return;
      }
      const { config, error } = await siteSupabase();
      if (error) {
        json(request, response, 501, { error });
        return;
      }
      // Checked before the body is read, so nobody without permission can make the server buffer 25 MB.
      const auth = await authorizePluginManager(
        config.supabaseUrl,
        config.supabasePublishableKey,
        (request.headers.authorization || '').replace(/^Bearer\s+/i, ''),
      );
      if (!auth.ok) {
        json(request, response, auth.status, { error: auth.error });
        return;
      }
      const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      let source;
      if (contentType === 'application/json') {
        const body = await readBody(request).catch(() => null);
        if (!body || typeof body.url !== 'string' || !body.url.trim()) {
          json(request, response, 400, { error: 'Send JSON like {"url": "https://…/plugin.zip"}.' });
          return;
        }
        source = { url: body.url.trim() };
      } else if (['application/zip', 'application/x-zip-compressed', 'application/octet-stream'].includes(contentType)) {
        if (Number(request.headers['content-length']) > MAX_ZIP_BYTES) {
          json(request, response, 413, { error: `Plugin ZIPs may be at most ${MAX_ZIP_BYTES / 1024 / 1024} MB.` });
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_ZIP_BYTES) {
            // Close the connection once the error is flushed, instead of reading the rest of the upload.
            response.on('finish', () => request.destroy());
            json(request, response, 413, { error: `Plugin ZIPs may be at most ${MAX_ZIP_BYTES / 1024 / 1024} MB.` });
            return;
          }
          chunks.push(chunk);
        }
        source = { zip: Buffer.concat(chunks) };
      } else {
        json(request, response, 415, { error: `Send the ZIP as application/zip, or a download URL as application/json (got "${contentType || 'no content type'}").` });
        return;
      }

      // One JSON object per line: progress steps as they happen — each carrying the mode that says how
      // the dialog labels it, which on this engine is always the disk — then the result or the error.
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const send = (event) => response.write(`${JSON.stringify(event)}\n`);
      try {
        const result = await installPlugin(
          source,
          auth,
          (step) => send({ type: 'step', step, mode: 'local' }),
          // The hook saved on Settings → Integrations → Deployments; `''` falls back to
          // `VERCEL_DEPLOY_HOOK_URL` inside `triggerDeployHook`. Read per request, so a hook saved a
          // minute ago is the one the next upload uses.
          { deployHook: await currentDeployHook() },
        );
        send({ type: 'result', result: { ...result, mode: 'local' } });
      } catch (error) {
        if (!(error instanceof InstallError)) console.error('Plugin installation failed:', error);
        send({
          type: 'error',
          status: error instanceof InstallError ? error.status : 500,
          error: error instanceof InstallError ? error.message : `Plugin installation failed on the server: ${error instanceof Error ? error.message : 'unknown error'}`,
        });
      }
      response.end();
      return;
    }
    if (url.pathname === '/api/plugin-files' || url.pathname === '/api/plugin-files/delete') {
      const { config, error } = await siteSupabase();
      if (error) {
        json(request, response, 501, { error });
        return;
      }
      const auth = await authorizePluginManager(
        config.supabaseUrl,
        config.supabasePublishableKey,
        (request.headers.authorization || '').replace(/^Bearer\s+/i, ''),
      );
      if (!auth.ok) {
        json(request, response, auth.status, { error: auth.error });
        return;
      }
      if (url.pathname === '/api/plugin-files' && request.method === 'GET') {
        json(request, response, 200, await listPluginFolders());
        return;
      }
      if (url.pathname === '/api/plugin-files/delete' && request.method === 'POST') {
        const body = await readBody(request);
        const result = await readActivePluginIds(auth).then((activeIds) => deletePluginFolder(body.id, { activeIds })).catch((error) => ({
          status: Number(error?.status) || 500,
          body: { error: `Deleting plugins/${String(body.id)} failed: ${error instanceof Error ? error.message : 'unknown error'}` },
        }));
        json(request, response, result.status, result.body);
        return;
      }
      json(request, response, 405, { error: 'Method not allowed' });
      return;
    }
    // The signed licence revocation list is published at a stable, vendor-neutral address
    // (`/api/v1/licenses/revoked`, next to the update API) and answered by the marketplace plugin's own
    // route, which holds the table and the signing key. It is the same handler on every host; Vercel does it
    // with a rewrite in `vercel.json`. A GET only: anything else falls through to the 404 below.
    // The account link is published beside it: `GET /api/v1/licenses/sync` (a connected site's key list,
    // ETag/304) and `POST /api/v1/licenses/connect` (a pairing code for a site token).
    // Nothing here names a plugin: `/api/v1/licenses/*` goes to `handlePluginRequest` as `__public/licenses/*`,
    // which resolves it only through the `publicRoutes` of the one plugin allowed to publish them
    // (`PUBLIC_ROUTE_PLUGINS` in `server/plugins.mjs`) - and answers 404 on a client edition, which has none.
    const licensePluginPath = url.pathname.startsWith('/api/v1/licenses/')
      ? `/api/plugins/__public/${url.pathname.slice('/api/v1/'.length)}`
      : url.pathname;
    if (licensePluginPath.startsWith('/api/plugins/')) {
      const chunks = [await readRawBody(request, MAX_PLUGIN_BODY_BYTES)];
      const config = publicConfig(await readConfig());
      const result = await handlePluginRequest({
        method: request.method,
        path: licensePluginPath.slice('/api/plugins/'.length),
        query: Object.fromEntries(url.searchParams),
        headers: request.headers,
        // Kept raw: Stripe webhook signatures are computed over the exact bytes received.
        rawBody: Buffer.concat(chunks),
        supabase: { url: config?.supabaseUrl, publishableKey: config?.supabasePublishableKey },
        origin: resolveOrigin(request.headers),
      });
      if (result.redirect) {
        response.writeHead(result.status || 302, { Location: result.redirect });
        response.end();
      } else if (result.text !== undefined) {
        response.writeHead(result.status, result.headers || { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end(result.text);
      } else {
        json(request, response, result.status, result.body ?? {}, result.headers || {});
      }
      return;
    }
    if (url.pathname === '/api/media-config' && request.method === 'GET') {
      // Reports only whether deletion is possible; never echoes a secret. The answer comes from the
      // provider credentials saved under Settings → Integrations, which is also what a delete uses, so
      // the Media screen cannot be told deletion works while it would silently leave the file behind.
      const media = await currentMedia();
      // The reason can quote an internal error, so only a signed-in caller (the Media screen and the
      // setup checklist send their token) gets it; everyone else learns only what is switched on.
      const signedIn = /^Bearer\s+\S+/i.test(String(request.headers.authorization || ''));
      json(request, response, 200, {
        ...describeDeleteSupport(media.configuration),
        provider: media.configuration.provider,
        readable: media.readable,
        reason: media.readable || !signedIn ? '' : publicErrorText(media.error),
      });
      return;
    }
    // The Setup Wizard's own endpoints: Step 0's "is this site installed?" and Step 3's "Test
    // Connection". The universal server answers these from its own handlers; this classic server
    // speaks PostgreSQL and Supabase, which is exactly what the wizard's Supabase and
    // self-hosted-Postgres paths need. Both answer JSON on every path, never the SPA fallback.
    if (url.pathname === '/api/install/check' && request.method === 'GET') {
      const config = await readConfig();
      json(request, response, 200, { installed: config?.installed === true, dbType: config?.dbType || 'supabase', engine: 'classic' });
      return;
    }
    if ((url.pathname === '/api/install/test-db' || url.pathname === '/api/install/check') && request.method === 'POST') {
      // A body that is not JSON is the wizard's to fix, and it must not become an opaque 500 here.
      const result = await testDatabase(await readBody(request).catch(() => ({})));
      json(request, response, result.status, result.body);
      return;
    }
    if (url.pathname === '/api/health' && request.method === 'GET') {
      const result = await reportHealth();
      json(request, response, result.status, result.body);
      return;
    }
    if (url.pathname === '/api/install-schema' && request.method === 'POST') {
      const body = await readBody(request);
      let result;
      try {
        result = await install(body);
      } catch (error) {
        if (error?.status === 409) {
          json(request, response, 409, { error: error.message });
          return;
        }
        throw error;
      }
      // The site the engine was told about no longer exists, and neither does anything rendered
      // from it. Re-point it and start again from the new project's settings.
      pageCachePurge();
      clearAssetCompressionCache();
      purgeSitemap();
      configureSecuritySettings(await currentConfig());
      await refreshSecuritySettings();
      json(request, response, 200, result);
      return;
    }
    // Anything else under /api/ is a mistake, not a page. Without this the SPA fallback below
    // answered `GET /api/health` with index.html and a 200, which is how a missing endpoint ends up
    // looking like a working one.
    if (url.pathname.startsWith('/api/')) {
      json(request, response, 404, { error: `No API endpoint at ${url.pathname}.` });
      return;
    }
    const config = request.method === 'GET' ? await currentConfig() : null;
    if (request.method === 'GET' && await serveFile(request, response, url.pathname, url.pathname, url, config)) return;
    if (request.method === 'GET') {
      // SPA fallback: serve index.html but keep the real path so SEO tags match the route.
      // If even index.html is missing, say so — this used to leave the request hanging.
      // The page's own static file when RWP Static Pages wrote one, otherwise the app shell.
      if (await serveFile(request, response, '/', url.pathname, url, config, htmlTemplateFor(root, url.pathname))) return;
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('dist/index.html is missing. Run "npm run build" before starting the server.\n');
      return;
    }
    json(request, response, 405, { error: 'Method not allowed' });
  } catch (error) {
    // Named after the route that actually failed. This used to say "Database setup failed" for
    // every request, which sent people to check their Supabase password over a media or plugin bug.
    const pathname = (() => {
      try {
        return new URL(request.url || '/', 'http://localhost').pathname;
      } catch {
        return request.url || '/';
      }
    })();
    if (error instanceof BodyTooLarge) {
      json(request, response, 413, { error: error.message });
      return;
    }
    if (error instanceof SyntaxError && /JSON/.test(error.message)) {
      json(request, response, 400, { error: 'The request body is not valid JSON.' });
      return;
    }
    const detail = publicErrorText(error instanceof Error ? error.message : 'Unknown server error');
    console.error(`${request.method} ${pathname} failed:`, error);
    json(request, response, 500, {
      error: pathname === '/api/install-schema'
        ? `Database setup failed: ${detail}`
        : `${request.method} ${pathname} failed on the server: ${detail}`,
    });
  }
});

/**
 * The direct-SQL half of the auto-setup: `options.installed = 'true'`, the statement the Setup Wizard
 * runs in Step 5, so a hand-configured site never needs that SQL pasted into the Supabase editor by hand.
 *
 * `withClient` is the same helper `install` above uses, and `describeDbError` is the one place that
 * strips the password out of a driver message — a log line is not allowed to be the place a connection
 * string leaks. `skipped` is the honest answer when there is no direct connection string to use:
 * `server.mjs` still treats the site as installed, because it is configured, and says so in the log.
 */
const seedInstalledOption = async (config) => {
  const url = [config.databaseUrl, databaseUrlFrom(process.env)]
    .find((value) => /^postgres(ql)?:\/\//i.test(String(value || '').trim()));
  if (!url) {
    return { status: 'skipped', reason: 'no direct PostgreSQL connection string in DATABASE_URL (or SUPABASE_DB_URL / POSTGRES_URL)' };
  }
  try {
    await withClient(url, (client) => client.query(
      `insert into public.options (option_name, option_value)
       values ('installed', 'true')
       on conflict (option_name) do update set option_value = excluded.option_value`,
    ));
    return { status: 'seeded' };
  } catch (error) {
    return { status: 'failed', reason: describeDbError(error, url) };
  }
};

/**
 * Site auto-setup, before anything is served — `server/autoSetup.mjs` does the work and logs
 * `[Auto-Setup] Site installation verified/auto-seeded in system_settings.`
 *
 * It runs *before* `configureSecuritySettings` below reads the config, so a site that had no
 * `data/react-wp-config.json` (the whole `.env.local`-only case) is written and marked installed before
 * the first request is limited, and before any route asks whether the site is installed.
 */
await ensureSiteInstalled({ seed: seedInstalledOption });

// Read once at startup so the very first request is already limited and already knows its rules,
// rather than running on the defaults until the first timer tick. A site that is not installed
// yet has nothing to read and keeps the defaults, which is correct.
configureSecuritySettings(publicConfig(await readConfig()));
await refreshSecuritySettings();

// After a release the database follows the code: runs once per process, in the background, behind an advisory
// lock, and only when the recorded fingerprints differ (`server/schemaMigrate.mjs`). It never throws and never
// blocks a request; with no direct database connection it does nothing and Dashboard → Updates says what to set.
{
  const bootConfig = await readConfig();
  if (bootConfig?.installed && (bootConfig.dbType || 'supabase') === 'supabase') void schemaUpdater.auto();
}

server.listen(port, () => {
  const settings = securitySettings();
  console.log(`React-WP server listening on port ${port}`);
  console.log(
    `Security: rate limit ${settings.rate_limit_enabled
      ? `${settings.rate_limit_auth_max}/${settings.rate_limit_api_max} per ${settings.rate_limit_window_minutes} min`
      : 'off'}`
    + `, anti-bot ${settings.anti_bot_provider}${settings.anti_bot_honeypot ? ' + honeypot' : ''}`
    + `, page cache ${settings.cache_enabled ? `on (${settings.cache_ttl_seconds}s)` : 'off'}`,
  );
});
