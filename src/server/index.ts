/**
 * Universal backend API engine — Hono.
 *
 * Hono speaks the standard Web Fetch API (`Request`/`Response`), so this single app runs unchanged
 * on a persistent Node server (`@hono/node-server`), serverless (Vercel/Netlify) and edge runtimes
 * (Cloudflare Workers/Pages, Bun, Deno). It replaces the Express-era `/api/install-schema` and
 * `server.mjs` dependency on Node-only routing with a runtime-agnostic router.
 *
 * The classic `server.mjs` remains available for the full-featured Supabase self-hosting path
 * (SEO prerendering, plugin installer, security middleware); this app is the universal core that
 * every deployment target can run.
 */
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import { publicErrorText } from '../../server/errorText.mjs';
import {
  createServerDbAdapter,
  describeDbError,
  runCoreMigrations,
  scrubConnection,
  scrubSecrets,
  type DBAdapter,
  type DbFilter,
  type DbRow,
  type DbValue,
} from '../lib/db/index';
import { createServerAuthAdapter, type AuthUser } from '../lib/auth/index';
import { hasCapability, isPlatformOwner, roles, type Capability, type UserRole } from '../lib/roles';
import { createStorageAdapter } from '../lib/storage/index';
import { dbTypeFrom, type RuntimeConfig } from '../lib/runtime';
import { readConfigFile, writeConfigFile, getRuntimeConfig, reloadRuntimeConfig } from './config';
import { pluginsRouter } from './routes/plugins';
import { pluginSchemaRouter } from './routes/pluginSchema';
import { updatesRouter } from './routes/updates';
import { registerCentralUpdateRoutes } from './routes/centralUpdates';
import { registerIntegrationRoutes } from './integrations';
import { registerAccountEmailRoutes } from './accountEmails';
import { pgConnectionString } from '../../server/pgConnection.mjs';
import { readInstalledState } from '../../server/installedState.mjs';
import { registerDeploymentRoutes } from './deployment';
import { registerLicenseLinkRoutes } from './licenseLink';
import { registerSchemaUpdateRoutes } from './schemaUpdate';
import { supabaseSchemaSql } from './schemaText';
import { registerAiAssistRoutes } from './aiAssist';
import { registerFirstRunRoutes } from './firstRun';
import { applySchemaPrivileges } from '../../server/schemaPrivileges.mjs';
import { recordCoreSchemaApplied } from '../../server/schemaMigrate.mjs';
import { PLATFORM_SETTING_KEYS } from '../../server/integrationConfig.mjs';
import { isSealedRowKey, plaintextSecrets } from '../../server/sealedRows.mjs';
import { isPrivateOption } from '../lib/privateOptions.js';
import { RuleDenied, isUnlistedTable, prepareWrite, readWithRules, type Caller } from './rowRules';

export const app = new Hono();

/**
 * The last line of defence: no route may ever answer with an opaque body.
 *
 * Hono's default error response is the plain text `Internal Server Error`. A browser — and the Setup
 * Wizard's `response.json()` — can only turn that into "Connection test failed (HTTP 500)"; on Vercel
 * an uncaught rejection can even surface as `FUNCTION_INVOCATION_FAILED`. Answering with a structured
 * JSON body (and preserving an `HTTPException`'s own status) guarantees the caller always sees a
 * reason, whatever escaped the handler that produced it.
 */
app.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  console.error(`${c.req.method} ${new URL(c.req.url).pathname} failed:`, error);
  const message = publicErrorText(error instanceof Error && error.message ? error.message : describeDbError(error));
  return c.json({ success: false, ok: false, error: message, message }, 500);
});

/**
 * Request bodies are read into memory, so each has a ceiling: 2 MB for ordinary JSON, more for the
 * routes that carry files (a media upload is base64, a plugin ZIP up to 25 MB). Over it: 413 before the
 * body is read, not after the process has buffered it. Registered first, so the limiter below reads a
 * body that is already bounded.
 */
const LARGE_BODY_ROUTES = /^\/api\/(?:media\/upload|admin\/plugins\/|plugins\/)/;
app.use('/api/*', async (c, next) => {
  const limit = LARGE_BODY_ROUTES.test(new URL(c.req.url).pathname) ? 40 * 1024 * 1024 : 2 * 1024 * 1024;
  return bodyLimit({
    maxSize: limit,
    onError: (ctx) => ctx.json({ success: false, ok: false, error: `The request is larger than ${limit / 1024 / 1024} MB.` }, 413),
  })(c, next);
});

/**
 * A per-address ceiling on the API. On this engine every page read goes through /api/db/query, so the
 * classic server's tiers (made for an API a page rarely calls) would throttle ordinary browsing; these
 * are generous for a person and still stop a script hammering the database. In memory, per process.
 * The address is the socket's, or X-Forwarded-For only with TRUST_PROXY=true; with neither known (a
 * serverless host without TRUST_PROXY) nothing is counted, rather than putting every visitor in one bucket.
 */
const API_WINDOW_MS = 60_000;
const API_LIMIT = 1200;
const API_WRITE_LIMIT = 120;
const apiHits = new Map<string, { count: number; resetAt: number }>();
const apiAddress = (c: Context): string => {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if ((env?.TRUST_PROXY || '').trim() === 'true') {
    const forwarded = (c.req.header('x-forwarded-for') || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress || '';
};
const overLimit = (key: string, limit: number, now: number): number => {
  if (apiHits.size > 50_000) for (const [stale, entry] of apiHits) if (entry.resetAt <= now) apiHits.delete(stale);
  const entry = apiHits.get(key);
  if (!entry || entry.resetAt <= now) {
    apiHits.set(key, { count: 1, resetAt: now + API_WINDOW_MS });
    return 0;
  }
  entry.count += 1;
  return entry.count > limit ? Math.ceil((entry.resetAt - now) / 1000) : 0;
};
app.use('/api/*', async (c, next) => {
  const address = apiAddress(c);
  if (!address) return next();
  const now = Date.now();
  // Every /api/db/query is a POST, reads included: its `action` says whether it writes.
  const pathname = new URL(c.req.url).pathname;
  const action = pathname === '/api/db/query'
    ? String((await c.req.json().catch(() => ({})) as { action?: unknown }).action || '')
    : '';
  const write = pathname === '/api/db/query'
    ? ['insert', 'update', 'upsert', 'delete', 'setOption', 'setSystemSetting', 'query', 'migrate'].includes(action)
    : c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.method !== 'OPTIONS';
  const wait = overLimit(`all:${address}`, API_LIMIT, now) || (write ? overLimit(`write:${address}`, API_WRITE_LIMIT, now) : 0);
  if (wait) {
    c.header('Retry-After', String(wait));
    return c.json({ success: false, ok: false, error: `Too many requests from this address. Try again in ${wait} seconds.` }, 429);
  }
  return next();
});

/**
 * The second half of that promise: a route that does not exist must not fall through to Hono's
 * plain-text `404 Not Found` either, because the client parses every reply as JSON — and on Vercel
 * an unrouted `/api/*` is how a rewrite that lost the path announces itself. Scoped to `/api/*`, so
 * a missing asset still gets a conventional 404.
 *
 * The one exception is the paths only the classic Node server can answer: the security engine's
 * counters, cached pages and clearance tickets, the plugin folder on disk, and the site reset are
 * per-process memory or a writable `plugins/`, which is why README's Deployment Options table marks
 * every one of them unavailable on a serverless host. What matters here is *how* this host says so:
 * `src/lib/security.ts` and `src/lib/pluginSchema.ts` both read a 404 **with no `error` in the body**
 * as `EndpointUnavailableError` — "this host cannot do it, and the settings are still saved" — and a
 * 404 **with** one as a failure to show an administrator. Answering these paths with the JSON below is
 * what made Settings → Security report `No API endpoint at /api/security/status.` as though the server
 * were broken. So they get the body a static host would have answered with: none. The empty body is
 * the contract, not an oversight.
 *
 * Per-plugin schema work used to be on that list, and is not any more: `schema-status`,
 * `install-schema` and `uninstall` are mounted below (`pluginSchemaRouter`) on the shared
 * implementations in `server/pluginUninstall.mjs` — the same code `server.mjs` runs — with the build's
 * plugin catalogue standing in for the `plugins/` folder it cannot have. A deployment answers them
 * with a status and a JSON body exactly as `npm start` does, which is why `src/lib/pluginSchema.ts`'s
 * "this host cannot do it" no longer fires on the paths that matter.
 */
const classicHostOnly = /^\/api\/(?:security\/|plugin-files|admin\/reset-site)/;

app.notFound((c) => {
  const { pathname } = new URL(c.req.url);
  if (!pathname.startsWith('/api/')) return c.text('Not Found', 404);
  if (classicHostOnly.test(pathname)) return c.body(null, 404);
  return c.json({ success: false, ok: false, error: `No API endpoint at ${pathname}.` }, 404);
});

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const num = (value: unknown): number | undefined => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

/** Maps a Setup Wizard request body into a full RuntimeConfig. */
function bodyToConfig(body: Record<string, unknown>): RuntimeConfig {
  const dbType = dbTypeFrom(str(body.dbType));
  const config: RuntimeConfig = {
    installed: false,
    dbType,
    supabaseUrl: str(body.supabaseUrl),
    supabasePublishableKey: str(body.supabasePublishableKey) || str(body.supabaseKey),
    supabaseServiceRoleKey: str(body.supabaseServiceRoleKey),
    databaseUrl: str(body.databaseUrl) || str(body.connectionString),
    dbHost: str(body.host) || str(body.dbHost),
    dbPort: num(body.port) ?? num(body.dbPort),
    dbName: str(body.database) || str(body.name) || str(body.dbName),
    dbUser: str(body.user) || str(body.dbUser),
    dbPassword: str(body.password) || str(body.dbPassword),
    connectionTimeoutMs: num(body.connectionTimeoutMs) ?? num(body.timeoutMs),
    sqliteFile: str(body.sqliteFile),
    libsqlAuthToken: str(body.libsqlAuthToken),
    jwtSecret: str(body.jwtSecret),
    storage: body.storage === 's3' ? 's3' : 'local',
    s3: (body.s3 as RuntimeConfig['s3']) ?? undefined,
  };
  return config;
}

/** Builds the `.env` block for serverless/read-only hosts (Step 5 of the wizard). */
function buildEnvString(config: RuntimeConfig): string {
  // Mirrors server/installEnv.mjs: one engine variable, none for Supabase (every reader defaults to it).
  const dbType = config.dbType || 'supabase';
  const lines: string[] = dbType === 'supabase' ? [] : [`VITE_DB_TYPE=${dbType}`];
  if (config.databaseUrl) lines.push(`DATABASE_URL=${config.databaseUrl}`);
  if (config.supabaseUrl) {
    lines.push(`VITE_SUPABASE_URL=${config.supabaseUrl}`);
    lines.push(`VITE_SUPABASE_PUBLISHABLE_KEY=${config.supabasePublishableKey || ''}`);
  }
  if (config.dbHost) {
    lines.push(`DB_HOST=${config.dbHost}`);
    lines.push(`DB_PORT=${config.dbPort ?? ''}`);
    lines.push(`DB_NAME=${config.dbName || ''}`);
    lines.push(`DB_USER=${config.dbUser || ''}`);
    lines.push(`DB_PASSWORD=${config.dbPassword || ''}`);
  }
  if (config.sqliteFile) lines.push(`SQLITE_FILE=${config.sqliteFile}`);
  if (config.libsqlAuthToken) lines.push(`LIBSQL_AUTH_TOKEN=${config.libsqlAuthToken}`);
  // A non-Supabase engine refuses to start without JWT_SECRET, so it is always there for one; Supabase signs its own.
  if (config.jwtSecret || dbType !== 'supabase') lines.push(`JWT_SECRET=${config.jwtSecret || ''}`);
  // Only what a host needs to *boot* is emitted here. Everything else the wizard collected — the
  // storage driver and its S3 credentials above all — is persisted to the `system_settings` table by
  // the install handler and read back from the database, so the platform stays agnostic.
  return lines.join('\n');
}

/**
 * The absolute ceiling for a database probe, in milliseconds.
 *
 * A serverless function (Vercel) must answer well before its own execution limit, so the whole probe
 * — building the adapter, opening a connection and running `select 1` — is raced against this timer.
 * On a persistent host it is just as correct: a wrong host or a firewall that silently drops packets
 * should surface as a clear error, not an endless spinner (an endless request becomes an opaque
 * platform 500 on Vercel).
 */
const DB_TEST_TIMEOUT_MS = 5000;

/** A short bound on releasing a probe's connection, so a stuck pool cannot hold the response open. */
const DB_TEST_CLOSE_TIMEOUT_MS = 1000;

/** Rejects with `message` unless `promise` settles within `ms` milliseconds. */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Releases a probe's connection without ever letting teardown escape.
 *
 * `close()` is wrapped in `Promise.resolve().then(...)` so a driver that throws synchronously (rather
 * than returning a rejected promise) becomes a rejection that is swallowed here, and the whole release
 * is bounded — a pool that ignores its own timeout can never hold the HTTP response open.
 */
async function closeAdapter(db: DBAdapter | null): Promise<void> {
  if (!db) return;
  await withTimeout(Promise.resolve().then(() => db.close()), DB_TEST_CLOSE_TIMEOUT_MS, 'close').catch(() => undefined);
}

/** GET /api/health — probes the configured backend. Bounded, and always JSON. */
app.get('/api/health', async (c) => {
  // The resolver every other route uses: environment variables by their real names (VITE_SUPABASE_URL, …),
  // then data/react-wp-config.json. It used to be `bodyToConfig(process.env)` — the Setup Wizard's request-body
  // parser, which knows `supabaseUrl`, not `VITE_SUPABASE_URL` — so every site configured only by its
  // environment (all Vercel sites) answered 503 "Supabase is not configured" while serving pages normally.
  const config = await getRuntimeConfig();
  let db: DBAdapter | null = null;
  try {
    const opened = await createServerDbAdapter(config);
    db = opened;
    const health = await withTimeout(
      opened.healthCheck(),
      DB_TEST_TIMEOUT_MS,
      `The database did not respond within ${DB_TEST_TIMEOUT_MS / 1000} seconds.`,
    );
    return c.json({ success: health.ok, ok: health.ok, dbType: config.dbType, message: health.message });
  } catch (error) {
    const message = scrubConnection(describeDbError(error), config.dbPassword);
    return c.json({ success: false, ok: false, dbType: config.dbType, error: message, message }, 503);
  } finally {
    await closeAdapter(db);
  }
});

/**
 * GET /api/install/check — reports whether a site has been provisioned. Environment-aware: a
 * serverless/edge run is "installed" when `DATABASE_URL` and an engine are present (`VITE_DB_TYPE`/`DB_TYPE`, or a Supabase URL); a persistent host
 * is "installed" when `data/react-wp-config.json` says so. Re-reads the file so it stays current even
 * in the very same process that just ran Step 5 (`POST /api/install-schema`).
 */
app.get('/api/install/check', async (c) => {
  const config = await getRuntimeConfig();
  const fileConfig = await readConfigFile();
  const installed = config.installed === true || (fileConfig !== null && fileConfig.installed !== false);
  // `engine` tells the Setup Wizard this server installs every database (server.mjs answers 'classic').
  return c.json({ installed, dbType: config.dbType ?? fileConfig?.dbType ?? null, engine: 'universal' });
});

/**
 * Shared Step 3 health check: builds an adapter from the wizard's credentials and probes it.
 *
 * Every failure mode — a malformed body, an unsupported backend, a missing Supabase project, a
 * rejected password, an SSL handshake mismatch, an unreachable host, or a driver that simply never
 * answers — is funnelled through one `try/catch` and answered with an HTTP 400 and a readable JSON
 * `{ success: false, error }`. The endpoint therefore never raises an unhandled rejection, which is
 * what made Vercel answer `HTTP 500` / `FUNCTION_INVOCATION_FAILED` for a cloud database it could
 * not reach. `ok`/`message` are kept alongside the new fields for older Setup Wizard bundles.
 */
const testDbHandler = async (c: Context) => {
  let db: DBAdapter | null = null;
  let password: string | undefined;
  try {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // Pin the connection timeout for every driver: `pg`'s pool, `mysql2`'s pool and the Supabase fetch.
    const config = bodyToConfig({ ...body, connectionTimeoutMs: DB_TEST_TIMEOUT_MS });
    password = config.dbPassword;
    db = await createServerDbAdapter(config);
    const health = await withTimeout(
      db.healthCheck(),
      DB_TEST_TIMEOUT_MS,
      `The database did not respond within ${DB_TEST_TIMEOUT_MS / 1000} seconds. Check that the host and port are reachable from your deployment.`,
    );
    if (!health.ok) {
      // `health.message` is already normalised by the driver, so only strip any leaked secret here.
      const message = scrubSecrets(health.message, password);
      return c.json({ success: false, ok: false, error: message, message }, 400);
    }
    return c.json({ success: true, ok: true, message: health.message });
  } catch (error) {
    const message = scrubConnection(describeDbError(error), password);
    return c.json({ success: false, ok: false, error: message, message }, 400);
  } finally {
    // Bound the teardown too: a pool that ignores its own timeout must not hold the response open, and
    // a driver whose `close()` throws must not turn a clean 400 into an opaque 500.
    await closeAdapter(db);
  }
};

/** POST /api/install/check — retained for backward compatibility with older bundles. */
app.post('/api/install/check', testDbHandler);

/** POST /api/install/test-db — Step 3 "Test Connection" button. */
app.post('/api/install/test-db', testDbHandler);

/** POST /api/install-schema — Step 5 schema migration + configuration provisioning. */
app.post('/api/install-schema', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const config = bodyToConfig(body);
  const deployment = str(body.deployment) || (body.saveSettings === true ? 'node' : 'serverless');
  const saveSettings = body.saveSettings === true || deployment === 'node';
  const siteTitle = str(body.siteTitle) || 'My React-WP Site';
  const siteTagline = str(body.siteTagline) || '';
  const adminUsername = str(body.adminUsername) || '';
  const adminEmail = str(body.adminEmail) || '';
  const adminPassword = str(body.adminPassword) || '';

  try {
    if (config.dbType === 'supabase') {
      return await installSupabase(c, body, config, saveSettings, siteTitle, adminEmail);
    }

    if (!adminEmail || !adminPassword) {
      return c.json({ error: 'Site title, admin email and admin password are required.' }, 400);
    }

    const db = await createServerDbAdapter(config);
    const health = await db.healthCheck();
    if (!health.ok) {
      await db.close().catch(() => undefined);
      return c.json({ error: health.message }, 400);
    }

    // The same lock the Supabase path has: once this database says it is installed, nobody can re-run the
    // installer against it — that would create a second administrator for whoever typed the email.
    const alreadyInstalled = await db.getOption<unknown>('installed', null).catch(() => null);
    if (alreadyInstalled === true || alreadyInstalled === 'true') {
      await db.close().catch(() => undefined);
      return c.json({ error: 'This site is already installed. The installer is locked. To start over, use Settings → Advanced → Reset Website.' }, 409);
    }
    // A running site's saved configuration is never rewritten from here: an empty database supplied by a
    // stranger would otherwise become the database this site serves.
    const running = await getRuntimeConfig();
    const keepRunningConfig = running.installed === true;

    await runCoreMigrations(db);
    const fullConfig: RuntimeConfig = { ...config, jwtSecret: config.jwtSecret || randomSecret(), installed: true };
    const auth = await createServerAuthAdapter(fullConfig, db);
    const signUp = await auth.signUp(adminEmail, adminPassword, 'administrator').catch(async (error: unknown) => {
      // Re-running the wizard is normal — it is how a site whose administrator ended up with the
      // wrong role is put right — and Supabase's own adapter tolerates an account that already
      // exists. The universal engine refuses it, so the account that is already there is looked up
      // and treated as the answer: everything below cares about its profile row, not about which run
      // created it. The stored password is left alone; a genuinely forgotten one is the Sign in
      // screen's job, not the installer's.
      if (!/already exists/i.test(String((error as Error)?.message))) throw error;
      const existing = await db.select('rwp_users', { where: { email: adminEmail.toLowerCase() }, limit: 1 }).catch(() => []);
      const id = existing[0]?.id;
      if (!id) throw error;
      return { session: null, user: { id: String(id), email: adminEmail, role: 'administrator' } };
    });
    const adminUserId = signUp.user?.id || str(body.adminUserId) || '';
    if (adminUsername && adminUserId) {
      await db.update('profiles', { where: { id: adminUserId } }, { display_name: adminUsername }).catch(() => undefined);
    }
    const admin = await confirmAdministrator(db, adminUserId, adminEmail);
    await db.setOption('site_title', siteTitle);
    await db.setOption('site_tagline', siteTagline);
    await db.setOption('admin_email', adminEmail);
    await db.setOption('installed', 'true');
    // Non-boot configuration lives in the database, not the `.env`: persist the storage driver (and
    // its S3 credentials, when chosen) so any deployment reads it back from `system_settings`.
    await db.setSystemSetting('storage', config.storage === 's3' ? 's3' : 'local');
    // Only persist S3 credentials when a usable set was actually provided; an empty object would
    // otherwise clobber a bucket saved by an earlier run.
    if (config.s3 && Object.values(config.s3).some(Boolean)) await db.setSystemSetting('s3', config.s3);
    await db.close().catch(() => undefined);

    if (saveSettings && keepRunningConfig) {
      return c.json({
        success: true,
        mode: 'persistent',
        installed: true,
        env: buildEnvString(fullConfig),
        admin,
        warning: 'This server already runs an installed site, so its saved configuration was left unchanged. To move it to another database, edit data/react-wp-config.json on the server and restart.',
      });
    }
    if (saveSettings) {
      await writeConfigFile({ ...fullConfig, installed: true });
      // Refresh the running process's in-memory config so /api/install/check and every API handler
      // see the new backend immediately — no restart required.
      await reloadRuntimeConfig();
      // The `.env` comes back here too. On this host the config file is what is read, but the same
      // block is what a Docker/Vercel copy of the site needs, and Step 5 offers it in both modes
      // rather than making anyone copy the values out of `data/react-wp-config.json` by hand.
      return c.json({ success: true, mode: 'persistent', installed: true, env: buildEnvString(fullConfig), admin });
    }
    return c.json({ success: true, mode: 'serverless', env: buildEnvString(fullConfig), admin });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 500);
  }
});

/**
 * Confirms that the account the installer just created really is an administrator, and reports the
 * role the row ends up with.
 *
 * The universal sign-up (`UniversalAuthAdapter.signUp`) writes both `rwp_users` and `profiles`, but
 * only the second write is best-effort — it is allowed to fail on a site whose core schema predates
 * that table — and a profile row that exists with the schema default is a subscriber. An
 * installation that quietly produces a subscriber where an administrator was asked for is the bug
 * this reports; the repair is one update, and the wizard shows the warning when even that fails
 * instead of leaving someone to find out in the database.
 */
async function confirmAdministrator(
  db: DBAdapter,
  userId: string,
  email: string,
): Promise<{ id?: string; email: string; role: string | null; warning?: string }> {
  const rows = userId ? await db.select('profiles', { where: { id: userId }, limit: 1 }).catch(() => []) : [];
  const row = rows[0];
  if (!row) {
    return {
      id: userId || undefined,
      email,
      role: null,
      warning: `No profile row was found for ${email}, so the administrator role could not be confirmed. Sign in and promote the account under Users.`,
    };
  }
  if (row.role === 'administrator') return { id: String(row.id), email, role: 'administrator' };
  // `columns` is what makes the adapter hand the written rows back. Without it the SQL drivers answer
  // an UPDATE with an empty array, so a repair that worked and one a policy refused would look
  // identical — the "a blocked write reports success" trap, in the other direction.
  const repaired = await db
    .update('profiles', { where: { id: userId }, columns: 'id,role' }, { role: 'administrator' })
    .then((updated) => updated.find((row) => String(row.role) === 'administrator'))
    .catch(() => undefined);
  if (repaired) return { id: String(row.id), email, role: 'administrator' };
  // Report what the row says *now*, not what it said before the attempt.
  const afterRepair = await db
    .select('profiles', { where: { id: userId }, limit: 1 })
    .then((rows) => rows[0]?.role)
    .catch(() => row.role);
  const current = typeof afterRepair === 'string' ? afterRepair : '';
  return {
    id: String(row.id),
    email,
    role: current || null,
    warning: `The profile row for ${email} still reads "${current || 'no role'}", so this site has no administrator. Promote the account under Users.`,
  };
}

/** A cryptographically random JWT secret for a fresh universal install. */
/** 32 random bytes as hex, for JWT_SECRET. Never Math.random: this signs every session. */
function randomSecret(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// `supabaseSchemaSql()` — the inlined `__RWP_SCHEMA_SQL__` text, or the file on a persistent host — lives in
// `./schemaText` so the automatic database update (`./schemaUpdate`) can read the same schema.

/**
 * Supabase provisioning over a direct PostgreSQL connection.
 *
 * The canonical schema is applied on every path — `supabase/schema.sql` is documented as safe to
 * re-run — so `options` and `profiles` exist before the steps below. The site options are then
 * seeded and the administrator's `profiles` row is linked to the account Supabase Auth created
 * client-side via `signUp` (see the Setup Wizard). That promotion can only happen here: the
 * `handle_new_user` trigger refuses the administrator role on purpose. `saveSettings` decides only
 * whether the answer is a written config file (persistent host) or the `.env` a read-only host
 * pastes — never whether the admin is created — and the promotion's result is read back and returned
 * so Step 5 can confirm the role rather than assume it (see `promoteSupabaseAdmin`).
 */
async function installSupabase(
  c: Context,
  body: Record<string, unknown>,
  config: RuntimeConfig,
  saveSettings: boolean,
  siteTitle: string,
  adminEmail: string,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const connectionString = resolveSupabaseConnection(config, body as any);
  if (!connectionString) {
    return c.json({ error: 'Supabase provisioning needs the database password (and project URL) or a full connection string.' }, 400);
  }
  const { Client } = await import('pg');
  const client = new Client({ connectionString: pgConnectionString(connectionString), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  try {
    await client.connect();
    // Lock the installer once the site is provisioned. A second run must not overwrite the seeded
    // options, promote a different administrator or re-apply schema over a live site. The check reads
    // the `installed` option over the direct connection rather than the environment, so it also holds
    // on Vercel — where the read-only filesystem keeps no config file and `DATABASE_URL`
    // are not set until the returned block is pasted in and the site redeployed. A factory reset
    // drops the `public` schema (and this option with it), which is what re-opens the wizard.
    // Two statements, never one `case` guard: Postgres resolves `public.options` before the guard runs, so
    // a single statement throws on the empty project this installer exists for (server/installedState.mjs).
    if ((await readInstalledState(client)).installed) {
      return c.json({ error: 'This site is already installed. The installer is locked. To start over, use Settings → Advanced → Reset Website.' }, 409);
    }
    const coreSchema = await supabaseSchemaSql();
    await client.query(coreSchema);
    // Before the options seed, because a site whose `anon` role has no grant on `public.options`
    // installs "successfully" and then shows the Setup Wizard to every visitor (`permission denied
    // for table options`, SQLSTATE 42501). The grants also set the default privileges the plugin
    // schemas inherit, so a table added by the shop or the chat never reintroduces it.
    await applySchemaPrivileges(client);
    // The installer just applied this exact schema: record it, so the first admin visit does not re-run it.
    await recordCoreSchemaApplied(client, coreSchema).catch(() => false);

    // Persist the non-boot configuration to `system_settings` (this direct connection bypasses RLS),
    // so the wizard no longer has to emit RWP_STORAGE/S3_* environment variables.
    await client.query(
      `insert into public.system_settings (setting_key, setting_value)
       values ('storage', $1)
       on conflict (setting_key) do update set setting_value = excluded.setting_value`,
      [JSON.stringify(config.storage === 's3' ? 's3' : 'local')],
    );
    // Only persist S3 credentials when a usable set was actually provided; an empty object would
    // otherwise clobber a bucket saved by an earlier run.
    if (config.s3 && Object.values(config.s3).some(Boolean)) {
      await client.query(
        `insert into public.system_settings (setting_key, setting_value)
         values ('s3', $1)
         on conflict (setting_key) do update set setting_value = excluded.setting_value`,
        [JSON.stringify(config.s3)],
      );
    }

    // Reported back to Step 5 so the wizard can confirm the role instead of assuming it: see
    // `promoteSupabaseAdmin`.
    let admin: { id?: string; email: string; role: string | null; warning?: string } | null = null;
    if (adminEmail) {
      await client.query(
        `insert into public.options (option_name, option_value)
         values ($1, $2), ($3, $4), ($5, $6)
         on conflict (option_name) do update set option_value = excluded.option_value`,
        ['site_title', siteTitle, 'admin_email', adminEmail, 'installed', 'true'],
      );
      admin = await promoteSupabaseAdmin(client, str(body.adminUserId) || '', adminEmail);
    }

    // The connection just used travels in the block in both modes: without `DATABASE_URL` (plus the Supabase URL, or `VITE_DB_TYPE` for another engine)
    // a deployment cannot report itself provisioned, and `SUPABASE_DB_URL`-style access is what lets
    // plugin SQL and the site reset run there without asking for the password again.
    const env = buildEnvString({ ...config, databaseUrl: config.databaseUrl || connectionString, installed: true });

    if (saveSettings) {
      // This host keeps `data/react-wp-config.json`; the block is returned anyway, because the same
      // site deployed to Docker or Vercel needs it and Step 5 offers it in both modes rather than
      // making anyone copy the values out of the config file by hand.
      return c.json({ success: true, mode: 'persistent', installed: true, env, admin });
    }

    // A read-only host cannot keep a config file, so the environment the deployed app still needs is
    // the rest of the answer: this is the block Step 5 shows and asks to be pasted into the platform.
    return c.json({ success: true, mode: 'serverless', env, admin });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 500);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Promotes the Setup Wizard's account over the direct connection and reports the role the profile
 * row actually carries afterwards.
 *
 * The account is created client-side (`supabase.auth.signUp`) because `handle_new_user` refuses the
 * administrator role on purpose — a role taken from a sign-up payload is the escalation path
 * `public.profiles` exists to close — so this is the only thing that can promote it. The INSERT
 * covers a project whose trigger did not exist yet when the account was made, the UPDATE covers the
 * `subscriber` row the trigger does create, and `returning` means "no rows" is reported as a warning
 * rather than mistaken for success: the silent version of that is how an installation ends up with
 * an administrator who is a subscriber.
 *
 * Matching is by email first, because that is what identifies an administrator, with the id the
 * browser got back from `signUp` as a second way in.
 */
async function promoteSupabaseAdmin(
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> },
  adminUserId: string,
  adminEmail: string,
): Promise<{ id?: string; email: string; role: string | null; warning?: string }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adminUserId) ? adminUserId : null;
  const result = await client.query(
    `insert into public.profiles (id, email, display_name, role)
     select u.id, u.email, coalesce(u.raw_user_meta_data ->> 'display_name', 'Administrator'), 'administrator'
     from auth.users u
     where lower(u.email) = lower($2) or ($1::uuid is not null and u.id = $1::uuid)
     on conflict (id) do update set role = 'administrator'
     returning id, email, role`,
    [uuid, adminEmail],
  );
  const row = result.rows[0];
  if (!row) {
    return {
      email: adminEmail,
      role: null,
      warning: `Supabase Auth has no account for ${adminEmail}, so nothing was promoted. Create that account (or sign up with it), then run this step again.`,
    };
  }
  return {
    id: String(row.id),
    email: String(row.email ?? adminEmail),
    role: row.role === null || row.role === undefined ? null : String(row.role),
  };
}

/** Builds a Supabase direct-connection string from the request, mirroring server/db.mjs. */
function resolveSupabaseConnection(config: RuntimeConfig, body: Record<string, string | undefined>): string | null {
  const supplied = (body.connectionString || body.databaseUrl || '').trim();
  const password = (body.dbPassword || body.password || '').trim();
  if (supplied) {
    return supplied
      .replace(/\[(?:YOUR-)?PASSWORD\]/gi, encodeURIComponent(password))
      .replace(/<PASSWORD>/gi, encodeURIComponent(password));
  }
  const projectRef = /^https?:\/\/([a-z0-9-]+)\.supabase\.(?:co|in)/i.exec(config.supabaseUrl || '')?.[1];
  if (password && projectRef) return `postgres://postgres:${encodeURIComponent(password)}@db.${projectRef}.supabase.co:5432/postgres`;
  if (config.databaseUrl) return config.databaseUrl;
  return null;
}

/** Resolves the server's own config (env + config file) for auth/media handlers. */
async function serverConfig(): Promise<RuntimeConfig> {
  return getRuntimeConfig();
}

// -- Universal authentication -------------------------------------------------

/** The roles a self-registered account may get: the list `handle_new_user` accepts on Supabase. */
const SELF_SIGNUP_ROLES = ['subscriber', 'contributor', 'author', 'editor'];

// Sign-in and sign-up throttles. This server has no rate limiter of its own (server.mjs's middleware only
// runs on the classic host), and these are the two routes a password guesser or an account farm uses.
// In memory, per process: a serverless host gets a separate budget per instance, which still slows a guesser.
const AUTH_WINDOW_MS = 15 * 60_000;
const authAttempts = new Map<string, number[]>();
const authAttemptsLeft = (key: string, limit: number, now = Date.now()): boolean => {
  const recent = (authAttempts.get(key) || []).filter((time) => now - time < AUTH_WINDOW_MS);
  if (recent.length) authAttempts.set(key, recent);
  else authAttempts.delete(key);
  return recent.length < limit;
};
const recordAuthAttempt = (key: string, now = Date.now()): void => {
  if (authAttempts.size > 20_000) {
    for (const [stale, times] of authAttempts) if (!times.some((time) => now - time < AUTH_WINDOW_MS)) authAttempts.delete(stale);
  }
  authAttempts.set(key, [...(authAttempts.get(key) || []), now]);
};
/** The caller's address, only when a trusted proxy says it (otherwise anyone picks their own bucket). */
const callerAddress = (c: Context): string => {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if ((env?.TRUST_PROXY || '').trim() !== 'true') return '';
  return (c.req.header('x-forwarded-for') || '').split(',')[0].trim().slice(0, 64);
};
const throttledAnswer = (c: Context) =>
  c.json({ error: 'Too many attempts. Wait a few minutes and try again.' }, 429);

app.post('/api/auth/signin', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = (str(body.email) || '').toLowerCase();
  const address = callerAddress(c);
  const keys = [`signin:${email}:${address}`, ...(address ? [`signin-ip:${address}`] : [])];
  if (!authAttemptsLeft(keys[0], 10) || (keys[1] && !authAttemptsLeft(keys[1], 30))) return throttledAnswer(c);
  let db: DBAdapter | null = null;
  try {
    const config = await serverConfig();
    db = await createServerDbAdapter(config);
    const auth = await createServerAuthAdapter(config, db);
    const session = await auth.signIn(email, str(body.password) || '');
    return c.json({ token: session.accessToken, user: session.user });
  } catch (error) {
    keys.forEach((key) => recordAuthAttempt(key));
    return c.json({ error: describeDbError(error) }, 401);
  } finally {
    await closeAdapter(db);
  }
});

/**
 * Self-registration. The role is never read from the request: it is the `default_user_role` option
 * (Settings → Accounts), limited to the roles above, and the route is closed while "Anyone can register"
 * is off. The installer creates the first administrator itself and never comes through here.
 */
app.post('/api/auth/signup', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = (str(body.email) || '').toLowerCase();
  const address = callerAddress(c);
  if (!authAttemptsLeft(`signup:${email}`, 3) || (address && !authAttemptsLeft(`signup-ip:${address}`, 10))) return throttledAnswer(c);
  recordAuthAttempt(`signup:${email}`);
  if (address) recordAuthAttempt(`signup-ip:${address}`);
  let db: DBAdapter | null = null;
  try {
    const config = await serverConfig();
    db = await createServerDbAdapter(config);
    const open = await db.getOption<unknown>('users_can_register', true).catch(() => true);
    if (open === false || open === 0 || ['false', '0'].includes(String(open).trim())) {
      return c.json({ error: 'This site is not accepting new accounts right now.' }, 403);
    }
    const configured = String(await db.getOption<unknown>('default_user_role', 'subscriber').catch(() => 'subscriber') ?? '');
    const role = SELF_SIGNUP_ROLES.includes(configured) ? configured : 'subscriber';
    const auth = await createServerAuthAdapter(config, db);
    const result = await auth.signUp(email, str(body.password) || '', role);
    return c.json({ user: result.user, session: result.session });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 400);
  } finally {
    await closeAdapter(db);
  }
});

app.get('/api/auth/me', async (c) => {
  const token = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return c.json({ user: null });
  try {
    const config = await serverConfig();
    const db = await createServerDbAdapter(config);
    const auth = await createServerAuthAdapter(config, db);
    const user = await auth.authenticate(token);
    return c.json({ user });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 401);
  }
});

app.post('/api/auth/signout', async (c) => {
  return c.json({ success: true });
});

// -- Media storage ------------------------------------------------------------

/**
 * The signed-in caller behind the request's bearer token, or null. Used by routes outside
 * `/api/db/query` that need the same identity and role.
 */
async function callerFrom(c: Context, config: RuntimeConfig, db: DBAdapter): Promise<Caller> {
  const token = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return { id: null, role: null };
  try {
    const user = await (await createServerAuthAdapter(config, db)).authenticate(token);
    return user ? { id: String(user.id), role: roleOf(user.role) } : { id: null, role: null };
  } catch {
    return { id: null, role: null };
  }
}

/**
 * What may be stored on this site's own disk or bucket, by declared type, and the extension it gets.
 * Uploads are served from the site's own address, so anything a browser would run as a page (HTML,
 * SVG, XML, JavaScript) is refused outright, and the name is always the server's choice.
 */
const MEDIA_TYPES: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'application/pdf': 'pdf', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg',
};
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

app.post('/api/media/upload', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const dataBase64 = str(body.dataBase64);
  const contentType = (str(body.contentType) || '').toLowerCase();
  const extension = MEDIA_TYPES[contentType];
  if (!dataBase64) return c.json({ error: 'dataBase64 is required.' }, 400);
  if (!extension) return c.json({ error: `"${contentType || 'unknown'}" files cannot be uploaded here. Allowed: ${Object.keys(MEDIA_TYPES).join(', ')}.` }, 415);
  if (dataBase64.length > Math.ceil(MAX_MEDIA_BYTES / 3) * 4) return c.json({ error: 'Files may be at most 25 MB.' }, 413);
  let db: DBAdapter | null = null;
  try {
    const config = await serverConfig();
    db = await createServerDbAdapter(config);
    const caller = await callerFrom(c, config, db);
    if (!caller.id) return c.json({ error: 'Sign in to upload files.' }, 401);
    if (!roleHas(caller.role, 'upload_files')) return c.json({ error: 'Your role cannot upload files; the upload_files capability is required.' }, 403);
    const bytes = Uint8Array.from(atob(dataBase64), (ch) => ch.charCodeAt(0));
    const base = (str(body.key) || 'file').split('/').pop()!.replace(/\.[^.]*$/, '').toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file';
    const key = `${caller.id}/${crypto.randomUUID()}-${base}.${extension}`;
    const result = await createStorageAdapter(config).putFile(key, bytes, contentType);
    return c.json({ url: result.url, key });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 500);
  } finally {
    await closeAdapter(db);
  }
});

app.delete('/api/media/:key{.+}', async (c) => {
  const key = decodeURIComponent(c.req.param('key'));
  let db: DBAdapter | null = null;
  try {
    const config = await serverConfig();
    db = await createServerDbAdapter(config);
    const caller = await callerFrom(c, config, db);
    if (!caller.id) return c.json({ error: 'Sign in to delete files.' }, 401);
    if (!roleHas(caller.role, 'upload_files')) return c.json({ error: 'Your role cannot delete files; the upload_files capability is required.' }, 403);
    // Keys are `<uploader id>/…` (see the upload route): yours, or anyone's with edit_others_posts.
    if (!key.startsWith(`${caller.id}/`) && !roleHas(caller.role, 'edit_others_posts')) {
      return c.json({ error: 'That file was uploaded by someone else.' }, 403);
    }
    await createStorageAdapter(config).deleteFile(key);
    return c.json({ success: true });
  } catch (error) {
    return c.json({ error: describeDbError(error) }, 500);
  } finally {
    await closeAdapter(db);
  }
});

// -- Plugin administration (in-memory ZIP upload → GitHub → Vercel) ------------
// Two routers on one base: the upload, and the lifecycle routes — schema status, install schema,
// uninstall. Both are file-system-or-GitHub choices made by the same host probe, and both answer the
// paths `server.mjs` serves, so a deployment behaves like `npm start` from the Plugins screen on.
app.route('/api/admin/plugins', pluginsRouter);
app.route('/api/admin/plugins', pluginSchemaRouter);

// -- Settings → Updates --------------------------------------------------------
// The check, the plan and the four ways an update is applied, at the paths `server.mjs` serves. Mounted
// on `/api/admin` because the family spans two prefixes (`/updates` and `/system/update`), and the router
// only claims its own four paths, so `/api/admin/*` anything else falls through as before.
//
// The platform's own API is registered first. Its two `/api/v1` paths exist on every deployment and answer
// 404 where this site is not the platform, because the repository a platform publishes from may live in
// its own `system_settings` rows; the `/api/admin/updates/check` alias is mounted only where the
// environment declares it (`RWP_RELEASE_REPO` / `RWP_CENTRAL_TOKEN`), so a customer's own
// `/api/admin/updates/check` keeps answering from the tenant router below.
registerCentralUpdateRoutes(app);
app.route('/api/admin', updatesRouter);

// -- Settings → Integrations ---------------------------------------------------
// The status read and the three credential tests, at the paths the shared module owns.
registerIntegrationRoutes(app);

// -- Settings → Emails ---------------------------------------------------------------
// Registration confirmation and password reset sent by the site itself (server/accountEmails.mjs).
registerAccountEmailRoutes(app);

// -- Settings → Integrations → GitHub & Vercel ------------------------------------
// The client's own repository and Vercel project, deployment status and Git-based core updates.
registerDeploymentRoutes(app);
registerLicenseLinkRoutes(app);
registerSchemaUpdateRoutes(app);
// First-Run Setup of a site launched with [react_wp_auto_installer]: schema + administrator from a signed claim.
registerFirstRunRoutes(app, { promoteAdmin: promoteSupabaseAdmin });

// -- The core AI assistant -----------------------------------------------------
// The status read and the one rewrite, at the path the shared module owns. Mounted here rather than in
// a router module because `ownsAiAssistPath` is already the list of paths.
registerAiAssistRoutes(app);

// -- Universal data API -------------------------------------------------------
//
// The browser cannot open a SQL connection, so the universal client's HttpDBAdapter forwards every
// read and write here as one structured request. Reads are public (a visitor must be able to load
// the site); writes need a signed-in session, and the tables that hold site-wide or account controls
// additionally need a capability — mirroring what the Supabase RLS policies enforce.

/** Actions a visitor may run without signing in. */
const PUBLIC_READ_ACTIONS = new Set(['select', 'selectOne', 'getOption', 'hasTable', 'healthCheck']);
/** Actions that run free-form SQL or DDL; administrator-only. */
const ADMIN_ACTIONS = new Set(['query', 'migrate']);
/** Tables whose rows must never be readable by an anonymous caller (they hold password hashes). */
const SENSITIVE_READ_TABLES = new Set(['rwp_users']);
/** Tables only a settings manager may read: they can hold secrets, so they are never public. */
const PRIVILEGED_READ_TABLES = new Set(['system_settings']);
/**
 * The capability a table needs for its writes. The tables whose rows belong to someone (pages, posts,
 * comments, media, profiles, profile_details, bookmarks) are narrowed to the caller's own rows by
 * `prepareWrite` (src/server/rowRules.ts); a table named nowhere needs manage_options.
 */
const WRITE_CAPABILITIES: Record<string, Capability> = {
  options: 'manage_options',
  system_settings: 'manage_options',
  theme_settings: 'manage_options',
  menus: 'manage_options',
  rwp_translations: 'manage_options',
  rwp_role_capabilities: 'manage_options',
  rwp_user_capabilities: 'manage_options',
  rwp_quota_overrides: 'manage_options',
  plugins: 'activate_plugins',
  rwp_users: 'edit_users',
  pages: 'edit_posts',
  posts: 'edit_posts',
  categories: 'manage_categories',
  media: 'upload_files',
  media_folders: 'upload_files',
  schema_migrations: 'manage_options',
};

/** Narrows any untrusted role string (profiles.role, a JWT claim) to a known role, or null. */
const roleOf = (value: unknown): UserRole | null =>
  typeof value === 'string' && (roles as readonly string[]).includes(value) ? (value as UserRole) : null;

const roleHas = (role: UserRole | null, capability: Capability): boolean =>
  role !== null && hasCapability(role, capability);

interface Denied {
  status: 401 | 403;
  message: string;
}

/**
 * The `setting_key` values a `system_settings` request names — in its filter, its patch, or the rows it
 * writes.
 *
 * Only used to decide whether a request touches a {@link PLATFORM_SETTING_KEYS} row, so it errs towards
 * returning nothing: a filter it cannot read (an `or`, a `not`) names no key, and the caller then refuses
 * a table-wide request instead of guessing that it is harmless. `body.where` is the shape an older
 * bundle still sends; the current client sends a whole `DbFilter` in `filter`.
 */
function settingKeysFrom(body: Record<string, unknown>): string[] {
  const keys: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value) keys.push(value);
    } else if (Array.isArray(value)) {
      value.forEach(add);
    } else if (value && typeof value === 'object') {
      add((value as { in?: unknown }).in);
    }
  };
  const filter = (body.filter as DbFilter | undefined)
    ?? (body.where ? ({ where: body.where as Record<string, DbValue> }) : undefined);
  add(filter?.where?.setting_key);
  add(filter?.in?.setting_key);
  add((body.patch as Record<string, unknown> | undefined)?.setting_key);
  const rows = body.rows;
  for (const row of Array.isArray(rows) ? rows : rows ? [rows] : []) {
    add((row as Record<string, unknown> | null)?.setting_key);
  }
  return keys;
}

/** The platform-owned key a request names, if it names one. */
const platformKeyOf = (body: Record<string, unknown>): string | undefined =>
  settingKeysFrom(body).find((key) => PLATFORM_SETTING_KEYS.includes(key));

/**
 * Returns the rejection to send back, or null when the request is allowed.
 *
 * Takes the whole request body rather than the table alone because one rule — the `system_settings` rows
 * that belong to the installation — can only be applied by looking at the `setting_key` the request
 * names, and that is not always the table.
 */
function authorizeRequest(action: string, body: Record<string, unknown>, role: UserRole | null): Denied | null {
  const table = str(body.table);
  if (PUBLIC_READ_ACTIONS.has(action)) {
    // Only table reads can expose anything sensitive; getOption/hasTable/healthCheck are probes.
    if ((action === 'select' || action === 'selectOne') && table && SENSITIVE_READ_TABLES.has(table) && !roleHas(role, 'list_users')) {
      return { status: 403, message: `Reading "${table}" requires the list_users capability.` };
    }
    if ((action === 'select' || action === 'selectOne') && table && PRIVILEGED_READ_TABLES.has(table) && !roleHas(role, 'manage_options')) {
      return { status: 403, message: `Reading "${table}" requires the manage_options capability.` };
    }
    /**
     * The three rows of `system_settings` that belong to the installation — the GitHub credential it
     * publishes with, the deploy hook that rebuilds it and the template it provisions sites from
     * (`PLATFORM_SETTING_KEYS`) — answer to the platform owner's roles alone (`administrator` and
     * `super_admin`, which is what `isPlatformOwner` asks), never to a role that was merely granted
     * `manage_options`.
     *
     * Nothing reads them with a bare `select`: the settings screens call `getSystemSetting`, one key at
     * a time, which the gate below covers. A table read is therefore refused unless it names the key it
     * wants, because an unfiltered one would hand a site administrator the whole table — token included —
     * and be a way round the per-key rule rather than a different feature.
     *
     * This is the copy of that rule a self-hosted backend needs. On Supabase the client talks to PostgREST
     * and the restrictive policy in `supabase/schema.sql` answers the same question; the browser asks
     * `isPlatformOwner` (`src/lib/roles.ts`) and the classic server's plugin routes ask
     * `authorizePlatformOwner` (`server/integrationSettings.mjs`).
     */
    if ((action === 'select' || action === 'selectOne') && table === 'system_settings' && !isPlatformOwner(role)) {
      const platform = platformKeyOf(body);
      if (platform) {
        return { status: 403, message: `"${platform}" belongs to the platform owner: only the administrator and super_admin roles may read it.` };
      }
      if (!settingKeysFrom(body).length) {
        return { status: 403, message: 'Reading "system_settings" needs the setting_key it wants; a whole-table read is the platform owner’s.' };
      }
    }
    return null;
  }

  // The same rows, the same rule on the way in: refused when the request names one, and refused when it
  // names none at all (a write addressed some other way — by id — cannot be shown to leave them alone).
  if ((action === 'getSystemSetting' || action === 'setSystemSetting') && !isPlatformOwner(role)) {
    const key = str(body.key) ?? '';
    if (PLATFORM_SETTING_KEYS.includes(key)) {
      return { status: role ? 403 : 401, message: `"${key}" belongs to the platform owner: only the administrator and super_admin roles may read or change it.` };
    }
  }

  // The rows that hold a sending or payment credential are stored sealed, and only the server can seal.
  // A plain-text secret written here would sit in the table readable, so it is refused and the caller is
  // told which route stores it (the Supabase database refuses the same write in `rwp_sealed_setting_guard`).
  if (action === 'setSystemSetting' && isSealedRowKey(str(body.key) ?? '')
    && plaintextSecrets(str(body.key) ?? '', body.value).length > 0) {
    return { status: 403, message: `"${str(body.key)}" holds credentials, which are stored sealed: save it from Settings → Integrations, which uses POST /api/integrations/row/save.` };
  }

  // System settings can hold secrets, so even reading one needs manage_options.
  if (action === 'getSystemSetting') {
    if (roleHas(role, 'manage_options')) return null;
    return { status: role ? 403 : 401, message: 'Reading system settings requires the manage_options capability.' };
  }

  // Writing one is a settings-manager action too.
  if (action === 'setSystemSetting') {
    if (roleHas(role, 'manage_options')) return null;
    return { status: role ? 403 : 401, message: 'Changing system settings requires the manage_options capability.' };
  }

  if (ADMIN_ACTIONS.has(action) || action === 'setOption') {
    if (roleHas(role, 'manage_options')) return null;
    return { status: role ? 403 : 401, message: 'This action requires the manage_options capability.' };
  }

  // Every remaining action is a write. Visitors who are not signed in write nothing (comments included,
  // exactly as on Supabase).
  if (role === null) return { status: 401, message: 'Sign in to change this site’s data.' };
  const capability = table ? WRITE_CAPABILITIES[table] ?? (isUnlistedTable(table) ? 'manage_options' : undefined) : 'manage_options';
  if (capability && !roleHas(role, capability)) {
    return { status: 403, message: `Your role cannot change "${table}"; the ${capability} capability is required.` };
  }
  // Super Admin is above Administrator: only a Super Admin hands it out (profiles_guard_role on Supabase).
  if ((table === 'profiles' || table === 'rwp_users') && role !== 'super_admin' && writtenRows(body).some((row) => row.role === 'super_admin')) {
    return { status: 403, message: 'Only a Super Admin can give someone the Super Admin role.' };
  }
  // The platform owner's three rows, which manage_options alone does not reach. A write has to name the
  // key it changes: one addressed by id could be any row, and this cannot tell which.
  if (table === 'system_settings' && !isPlatformOwner(role)) {
    const platform = platformKeyOf(body);
    if (platform) {
      return { status: 403, message: `"${platform}" belongs to the platform owner: only the administrator and super_admin roles may change it.` };
    }
    if (!settingKeysFrom(body).length) {
      return { status: 403, message: 'Changing "system_settings" needs the setting_key it changes; the platform owner’s rows are not reachable any other way.' };
    }
  }
  return null;
}

/** The row objects a write carries, in `patch` or `rows`. */
function writtenRows(body: Record<string, unknown>): Array<Record<string, unknown>> {
  return (['patch', 'rows'] as const).flatMap((key) => {
    const value = body[key];
    const list = Array.isArray(value) ? value : value ? [value] : [];
    return list.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object');
  });
}

/**
 * Drops columns a signed-in user must not set on their own row: the role (escalation) and the email,
 * which other screens show as the account's address and which only the sign-in system may change.
 */
function stripPrivilegedColumns(table: string, body: Record<string, unknown>, role: UserRole | null): void {
  if (table !== 'profiles' || roleHas(role, 'edit_users')) return;
  for (const row of writtenRows(body)) {
    delete row.role;
    delete row.email;
  }
}

/**
 * The filter an update/delete arrived with.
 *
 * The current client sends a whole `DbFilter` in `filter` — equality, but also `in`, ranges, `not`
 * and `or` — while an older bundle may still send a plain `where`. The adapter refuses a filter that
 * narrows nothing, so a request carrying neither is rejected instead of run against every row.
 */
function writeFilter(body: Record<string, unknown>): DbFilter {
  const filter = body.filter as DbFilter | undefined;
  if (filter && typeof filter === 'object') return filter;
  const where = body.where as Record<string, DbValue> | undefined;
  return where && typeof where === 'object' ? { where } : {};
}

/** Runs one already-authorized operation against the server's own database adapter. */
async function executeDbAction(db: DBAdapter, action: string, body: Record<string, unknown>): Promise<unknown> {
  const table = str(body.table) ?? '';
  switch (action) {
    case 'select':
      return db.select(table, (body.filter as DbFilter | undefined) ?? {});
    case 'selectOne':
      return db.selectOne(table, (body.filter as DbFilter | undefined) ?? {});
    case 'insert':
      return db.insert(table, (body.rows as DbRow | DbRow[]) ?? {});
    case 'update':
      return db.update(table, writeFilter(body), (body.patch as DbRow) ?? {});
    case 'upsert':
      return db.upsert(table, (body.rows as DbRow[]) ?? [], body.conflictColumns as string[] | undefined, body.ignoreDuplicates === true);
    case 'delete':
      return db.delete(table, writeFilter(body));
    case 'getOption':
      return db.getOption(str(body.name) ?? '', body.fallback);
    case 'setOption':
      await db.setOption(str(body.name) ?? '', body.value);
      return true;
    case 'getSystemSetting':
      return db.getSystemSetting(str(body.key) ?? '', body.fallback);
    case 'setSystemSetting':
      await db.setSystemSetting(str(body.key) ?? '', body.value);
      return true;
    case 'hasTable':
      return db.hasTable(table);
    case 'healthCheck':
      return db.healthCheck();
    case 'query':
      return db.query(String(body.sql ?? ''), (body.params as DbValue[]) ?? []);
    case 'migrate':
      await db.migrate(String(body.schema ?? ''));
      return true;
    default:
      throw new Error(`Unsupported database action: ${action || '(missing)'}`);
  }
}

/**
 * POST /api/db/query — the endpoint behind the browser's HttpDBAdapter.
 *
 * It receives one structured `DBAdapter` call, authorizes it, runs it against the active
 * SQLite/PostgreSQL/MySQL adapter and answers `{ data }` (or `{ error }` with a 4xx/5xx status).
 */
app.post('/api/db/query', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = str(body.action);
  const table = str(body.table);
  if (!action) return c.json({ error: { message: 'A database action is required.' } }, 400);
  if (!table && !['getOption', 'setOption', 'getSystemSetting', 'setSystemSetting', 'healthCheck', 'query', 'migrate'].includes(action)) {
    return c.json({ error: { message: 'A table is required for this action.' } }, 400);
  }

  const config = await getRuntimeConfig();
  let db: DBAdapter | null = null;
  try {
    const opened = await createServerDbAdapter(config);
    db = opened;
    const token = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '');
    let user: AuthUser | null = null;
    if (token) {
      try {
        const auth = await createServerAuthAdapter(config, opened);
        user = await auth.authenticate(token);
      } catch {
        // A missing JWT secret or an unreadable user table simply means "not signed in".
        user = null;
      }
    }

    const role = roleOf(user?.role);
    const denial = authorizeRequest(action, body, role);
    if (denial) return c.json({ error: { message: denial.message } }, denial.status);

    const caller: Caller = { id: user ? String(user.id) : null, role };
    // The rows each caller may read or change: Supabase's RLS, for a database that has none.
    if ((action === 'select' || action === 'selectOne') && table) {
      return c.json({ data: await readWithRules(opened, action, table, (body.filter as DbFilter | undefined) ?? {}, caller) });
    }
    if (action === 'getOption' && isPrivateOption(body.name) && !roleHas(role, 'manage_options')) {
      return c.json({ data: body.fallback ?? null });
    }
    if (['insert', 'update', 'upsert', 'delete'].includes(action) && table) {
      await prepareWrite(opened, action, table, body, caller);
    }

    stripPrivilegedColumns(table ?? '', body, role);
    const data = await executeDbAction(opened, action, body);
    return c.json({ data });
  } catch (error) {
    if (error instanceof RuleDenied) return c.json({ error: { message: error.message } }, error.status);
    return c.json({ error: { message: describeDbError(error) } }, 500);
  } finally {
    await closeAdapter(db);
  }
});

export default app;

