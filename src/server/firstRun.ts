/**
 * First-Run Setup: the screen a site launched with `[react_wp_auto_installer]` shows on its first visit.
 *
 * Such a site is deployed by Vercel's Deploy button with the Supabase Marketplace integration, so its
 * environment already holds every database credential (`SUPABASE_URL`, `SUPABASE_ANON_KEY`,
 * `SUPABASE_SERVICE_ROLE_KEY`, `POSTGRES_URL*` — read through `src/lib/envNames.js`) while its database is
 * still empty. The Setup Wizard's credential steps would only ask for what the host already has, so this
 * asks for three things — the site title, and the administrator's password (the email comes from the
 * signed claim) — and does the rest:
 *
 *   GET  /api/first-run/status   `{ needed }`: true only while the database has no installed site
 *   POST /api/first-run          `{ claim, siteTitle, password }` → schema, administrator, options
 *
 * Who may run it is decided by the claim, not by who arrives first: `?rwp_claim=` is a token react-wp.com
 * signed for this exact address and for the email of the account that launched it (`server/siteClaim.mjs`),
 * checked with the public key this build carries. The account is created with that email, confirmed, and
 * promoted to `administrator` — never `super_admin`, which belongs to the platform owner on react-wp.com.
 *
 * Once `options.installed = 'true'` is written, both routes are closed for good: `status` answers
 * `needed: false` and the setup answers 403. A factory reset (which drops `public`) is the only way back.
 *
 * Secrets this site is missing (`RWP_SECRET_BOX_KEY`, `SESSION_COOKIE_SECRET`) are generated here and shown
 * once, in the answer, for the owner to add to Vercel. They are never written to the database: a key kept
 * next to what it encrypts protects nothing.
 *
 * Served by the universal engine only (Vercel runs it). `server.mjs` has no such route and answers 404,
 * which the browser reads as "no first run here".
 */
import type { Context, Hono } from 'hono';
import { randomBytes } from 'node:crypto';
import { supabaseSchemaSql } from './schemaText';
import { reloadRuntimeConfig } from './config';
import { describeDbError, scrubSecrets } from '../lib/db/index';
import {
  ENV_NAMES,
  databaseUrlFrom,
  dbTypeNameFrom,
  envSource,
  secretBoxKeyFrom,
  siteUrlFrom,
  supabasePublishableKeyFrom,
  supabaseSecretKeyFrom,
  supabaseUrlFrom,
} from '../lib/envNames.js';
import { applySchemaPrivileges } from '../../server/schemaPrivileges.mjs';
import { recordCoreSchemaApplied } from '../../server/schemaMigrate.mjs';
import { siteOriginOf, verifySiteClaim, verifySiteOwner } from '../../server/siteClaim.mjs';
import { DEFAULT_CATALOGUE_ORIGIN } from '../../server/catalogueUpdates.mjs';
import { pgConnectionString } from '../../server/pgConnection.mjs';
import { readInstalledState } from '../../server/installedState.mjs';

type Env = Record<string, string | undefined>;
type PgClient = {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
};
type AdminResult = { id?: string; email: string; role: string | null; warning?: string };
export type PromoteAdmin = (client: PgClient, adminUserId: string, adminEmail: string) => Promise<AdminResult>;

const MIN_PASSWORD = 12;
const env = (): Env => (globalThis as { process?: { env?: Env } }).process?.env ?? {};
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
/** The password inside a connection string, so an error message that quotes it can be scrubbed. */
const passwordOf = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).password);
  } catch {
    return '';
  }
};

/** Once this process has seen an installed database it never asks again. */
let installedSeen = false;
/** A short memory of "still empty", so a burst of first visits does not open a connection each. */
let emptySeenAt = 0;

/** What this deployment can do on its own: the canonical values, wherever they were found. */
export function firstRunEnvironment(source: Env = env()) {
  const dbType = (dbTypeNameFrom(source) || 'supabase').toLowerCase();
  return {
    supabase: dbType === 'supabase',
    supabaseUrl: supabaseUrlFrom(source),
    publishableKey: supabasePublishableKeyFrom(source),
    secretKey: supabaseSecretKeyFrom(source),
    databaseUrl: databaseUrlFrom(source),
  };
}

async function openClient(databaseUrl: string, timeoutMs = 15000): Promise<PgClient> {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: pgConnectionString(databaseUrl), ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: timeoutMs }) as unknown as PgClient;
  await client.connect();
  return client;
}

/** True when the database already holds an installed site: the `installed` option, or any administrator. */
async function isInstalled(client: PgClient): Promise<boolean> {
  // Never one statement with a `case` guard: an empty database fails it (server/installedState.mjs).
  const state = await readInstalledState(client);
  return state.installed || state.hasAdmin;
}

/** The address this request reached. On Vercel the forwarded host is the one the visitor typed. */
function requestOrigin(c: Context): string {
  const source = env();
  if (source.VERCEL) {
    const host = str(c.req.header('x-forwarded-host') || c.req.header('host')).split(',')[0].trim();
    return siteOriginOf(`https://${host}`);
  }
  return siteOriginOf(new URL(c.req.url).origin);
}

/** Supabase Admin API headers. A new `sb_secret_` key is not a JWT and goes in `apikey` alone. */
const adminHeaders = (secretKey: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  apikey: secretKey,
  ...(secretKey.split('.').length === 3 ? { Authorization: `Bearer ${secretKey}` } : {}),
});

/** Creates the administrator's account, confirmed, or sets the password of one a failed run left behind. */
async function upsertAuthUser(client: PgClient, { supabaseUrl, secretKey, email, password, siteTitle }: {
  supabaseUrl: string; secretKey: string; email: string; password: string; siteTitle: string;
}): Promise<string> {
  const base = supabaseUrl.replace(/\/+$/, '');
  const existing = await client.query('select id from auth.users where lower(email) = lower($1) limit 1', [email]);
  const id = existing.rows[0]?.id ? String(existing.rows[0].id) : '';
  const response = await fetch(id ? `${base}/auth/v1/admin/users/${encodeURIComponent(id)}` : `${base}/auth/v1/admin/users`, {
    method: id ? 'PUT' : 'POST',
    headers: adminHeaders(secretKey),
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: `${siteTitle} administrator`.slice(0, 80) },
    }),
  });
  const payload = await response.json().catch(() => ({})) as { id?: string; msg?: string; message?: string; error_description?: string };
  if (!response.ok) {
    const reason = payload.msg || payload.message || payload.error_description || `HTTP ${response.status}`;
    throw new Error(`Supabase did not create the administrator account: ${reason}`);
  }
  return id || str(payload.id);
}

const generateKey = () => randomBytes(32).toString('hex');

/** Asks the platform that launched this site who owns it (automatic one-click launches). Null when it knows of none. */
async function ownerFromPlatform(origin: string) {
  const central = siteOriginOf(env().RWP_CENTRAL_URL) || DEFAULT_CATALOGUE_ORIGIN;
  const response = await fetch(`${central}/api/plugins/rwp-saas-installer/auto-launch/owner?site=${encodeURIComponent(origin)}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = (await response.json().catch(() => null)) as { owner?: unknown } | null;
  return verifySiteOwner(str(payload?.owner), { siteOrigin: origin });
}

/**
 * Sends this new site's keys to the platform that launched it, which mails them once to the launcher's own address
 * (the owner chose this; see the installer README for what it exposes). Best effort: false when it was not mailed.
 */
async function mailKeysToOwner(central: string, site: string, secrets: Record<string, string>): Promise<boolean> {
  const platform = siteOriginOf(central) || siteOriginOf(env().RWP_CENTRAL_URL) || DEFAULT_CATALOGUE_ORIGIN;
  const response = await fetch(`${platform}/api/plugins/rwp-saas-installer/auto-launch/secrets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ site, secrets }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);
  return Boolean(response?.ok);
}

/** Per-instance throttle for the setup POST: it is public until the site is installed. */
const attempts: number[] = [];
const ATTEMPT_WINDOW_MS = 15 * 60_000;
const ATTEMPT_LIMIT = 20;
const throttled = (now = Date.now()) => {
  while (attempts.length && now - attempts[0] > ATTEMPT_WINDOW_MS) attempts.shift();
  if (attempts.length >= ATTEMPT_LIMIT) return true;
  attempts.push(now);
  return false;
};

/** `host:port/database` of a connection string, never its user or password. */
const describeConnection = (url: string) => {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname, port: parsed.port || '5432', database: parsed.pathname.replace(/^\//, '') || 'postgres', user: decodeURIComponent(parsed.username || '') };
  } catch {
    return null;
  }
};

export function registerFirstRunRoutes(app: Hono, { promoteAdmin }: { promoteAdmin: PromoteAdmin }): void {
  /**
   * The public half of this deployment's database configuration (the project address and the publishable key:
   * what any page of the site would carry). A page built before Vercel attached the Supabase variables has none,
   * and without this it would open the Setup Wizard on a site that is configured on the server.
   */
  app.get('/api/runtime-config', (c) => {
    const setup = firstRunEnvironment();
    c.header('Cache-Control', 'no-store');
    if (!setup.supabase || !setup.supabaseUrl || !setup.publishableKey) return c.json({});
    return c.json({ dbType: 'supabase', supabaseUrl: setup.supabaseUrl, supabasePublishableKey: setup.publishableKey });
  });

  app.get('/api/first-run/status', async (c) => {
    const setup = firstRunEnvironment();
    if (installedSeen || !setup.supabase || !setup.supabaseUrl) return c.json({ needed: false });
    // Said out loud, because the recovery screen is otherwise left with only "table not found" to show.
    if (!setup.databaseUrl) {
      return c.json({
        needed: false,
        error: 'This deployment has no database connection string, so it cannot create its tables. Add DATABASE_URL (or connect the Supabase integration, which writes POSTGRES_URL_NON_POOLING), then redeploy.',
      });
    }
    if (Date.now() - emptySeenAt < 10_000) return c.json({ needed: true, ready: Boolean(setup.secretKey) });
    let client: PgClient | null = null;
    try {
      client = await openClient(setup.databaseUrl, 5000); // the boot screen is waiting on this answer
      if (await isInstalled(client)) {
        installedSeen = true;
        return c.json({ needed: false });
      }
      emptySeenAt = Date.now();
      return c.json({
        needed: true,
        // Without the secret key the account cannot be created here; the screen says which variable to add.
        ready: Boolean(setup.secretKey),
        missing: setup.secretKey ? [] : ['SUPABASE_SECRET_KEY'],
      });
    } catch (error) {
      // An unreachable database is the recovery screen's to report, not a first run.
      // Scrubbed: this route is public, and a driver message can quote the connection string.
      return c.json({ needed: false, error: `The server could not check its database: ${scrubSecrets(describeDbError(error), passwordOf(setup.databaseUrl))}` });
    } finally {
      await client?.end().catch(() => undefined);
    }
  });

  app.post('/api/first-run', async (c) => {
    if (installedSeen) return c.json({ error: 'This site is already set up. First-Run Setup is closed.' }, 403);
    if (throttled()) return c.json({ error: 'Too many attempts. Wait a few minutes and try again.' }, 429);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // Two ways in. A setup link (claim) with the password it carries; or no link at all, where the platform says who
    // the owner is and which password hash to set, and nothing the visitor sends is used.
    const hosted = !str(body.claim);
    const password = hosted ? randomBytes(32).toString('base64url') : typeof body.password === 'string' ? body.password : '';
    if (password.length < MIN_PASSWORD) return c.json({ error: `The password must be at least ${MIN_PASSWORD} characters long.` }, 400);
    if (password.length > 200) return c.json({ error: 'The password is too long.' }, 400);

    const setup = firstRunEnvironment();
    if (!setup.supabase || !setup.supabaseUrl || !setup.databaseUrl) {
      return c.json({ error: 'This deployment has no Supabase database connected, so First-Run Setup cannot run here. Use the Setup Wizard instead.' }, 409);
    }
    if (!setup.secretKey) {
      return c.json({ error: 'This deployment has no SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), which creates the administrator account. Add it in Vercel → Settings → Environment Variables, redeploy, and reload this page.' }, 503);
    }

    const origin = requestOrigin(c);
    let email: string;
    let central: string;
    let githubApp: string;
    let title: string;
    let passwordHash = '';
    if (hosted) {
      const owner = await ownerFromPlatform(origin);
      if (!owner) return c.json({ error: 'No launch is waiting for this address.', code: 'no_owner' }, 404);
      ({ email, central, githubApp, title, passwordHash } = owner);
    } else {
      const verified = verifySiteClaim(str(body.claim), { siteOrigin: origin });
      if (!verified.ok) return c.json({ error: verified.error }, 403);
      ({ email, central, githubApp, title } = verified.claim);
    }
    // The title the owner gave at launch rides in the signed answer; a typed one (the form, after a lost link) wins.
    const siteTitle = ((hosted ? '' : str(body.siteTitle)) || title || 'My React-WP site').slice(0, 120);

    let client: PgClient | null = null;
    try {
      client = await openClient(setup.databaseUrl);
      // The hard lock: an installed database never runs this again, whoever holds a claim.
      if (await isInstalled(client)) {
        installedSeen = true;
        return c.json({ error: 'This site is already set up. First-Run Setup is closed.' }, 403);
      }

      const coreSchema = await supabaseSchemaSql();
      await client.query(coreSchema);
      // Before any option is written: without the grants the anon role cannot read `options`, and the
      // installed site would greet every visitor with the Setup Wizard (see installSupabase in ./index.ts).
      await applySchemaPrivileges(client);
      await recordCoreSchemaApplied(client, coreSchema).catch(() => false);

      const userId = await upsertAuthUser(client, { supabaseUrl: setup.supabaseUrl, secretKey: setup.secretKey, email, password, siteTitle });
      // The generated password is known only to its owner: set the hash the platform sent over the random one.
      if (passwordHash) await client.query('update auth.users set encrypted_password = $1 where id = $2', [passwordHash, userId]);
      const admin = await promoteAdmin(client, userId, email);
      if (admin.role !== 'administrator') {
        // Not marked installed, so the owner can run this again once the account exists.
        return c.json({ error: admin.warning || `The account ${email} could not be made an administrator.`, admin }, 500);
      }

      const siteUrl = siteUrlFrom(env()) || origin;
      await client.query(
        `insert into public.options (option_name, option_value)
         values ($1, $2), ($3, $4), ($5, $6)
         on conflict (option_name) do update set option_value = excluded.option_value`,
        ['site_title', siteTitle, 'admin_email', email, 'site_url', siteUrl],
      );
      // Last: everything above can be retried until this row exists.
      await client.query(
        `insert into public.options (option_name, option_value) values ('installed', 'true')
         on conflict (option_name) do update set option_value = excluded.option_value`,
      );
      installedSeen = true;
      await reloadRuntimeConfig().catch(() => undefined);

      const source = env();
      const generated: Record<string, string> = {};
      if (!secretBoxKeyFrom(source)) generated.RWP_SECRET_BOX_KEY = generateKey();
      if (!str(source.SESSION_COOKIE_SECRET)) generated.SESSION_COOKIE_SECRET = generateKey();

      const keysEmailed = await mailKeysToOwner(central, origin, {
        supabaseUrl: setup.supabaseUrl,
        publishableKey: setup.publishableKey,
        secretKey: setup.secretKey,
        databaseUrl: setup.databaseUrl,
        ...generated,
      });

      // What to add in Vercel so this project carries the canonical names. Secret values that already live in
      // Vercel are never echoed back: the owner copies them there from the variable that holds them now.
      const canonical = [
        { name: 'VITE_DB_TYPE', value: 'supabase', from: '' },
        { name: 'VITE_SUPABASE_URL', value: setup.supabaseUrl, from: envSource(source, ENV_NAMES.supabaseUrl) },
        { name: 'VITE_SUPABASE_PUBLISHABLE_KEY', value: setup.publishableKey, from: envSource(source, ENV_NAMES.supabasePublishableKey) },
        { name: 'DATABASE_URL', value: '', from: envSource(source, ['DATABASE_URL', 'SUPABASE_DB_URL', 'POSTGRES_URL_NON_POOLING', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL']) },
        { name: 'SUPABASE_SECRET_KEY', value: '', from: envSource(source, ENV_NAMES.supabaseSecretKey) },
        { name: 'SITE_URL', value: siteUrl, from: str(source.SITE_URL) ? 'SITE_URL' : '' },
      ].filter((row) => row.from !== row.name);

      return c.json({
        success: true,
        installed: true,
        admin: { email, role: admin.role },
        site: { url: siteUrl, title: siteTitle, adminUrl: `${siteUrl}/admin` },
        supabase: { url: setup.supabaseUrl, dashboard: 'https://supabase.com/dashboard' },
        database: describeConnection(setup.databaseUrl),
        generated,
        keysEmailed,
        canonical,
        central: central || '',
        githubApp: githubApp || '',
      });
    } catch (error) {
      return c.json({ error: describeDbError(error) }, 500);
    } finally {
      await client?.end().catch(() => undefined);
    }
  });
}
