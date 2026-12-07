/**
 * The canonical environment variable names, and the older or third-party names each one still accepts.
 *
 * Every site — react-wp.com, a site the `[react_wp_installer]` wizard built, and a site launched with the
 * `[react_wp_auto_installer]` Deploy button — is configured with the same names:
 *
 *   VITE_DB_TYPE                   database engine (`supabase` when absent)
 *   DATABASE_URL                   direct PostgreSQL URI (session mode, port 5432) for DDL and migrations
 *   VITE_SUPABASE_URL              public Supabase project URL
 *   VITE_SUPABASE_PUBLISHABLE_KEY  public Supabase publishable (anon) key
 *   SUPABASE_SECRET_KEY            server-only Supabase secret (service role) key — never VITE_
 *   RWP_SECRET_BOX_KEY             server-only key that seals stored tokens (server/deploy/secretBox.mjs)
 *   SESSION_COOKIE_SECRET          server-only key that signs the session cookie
 *   SITE_URL                       the site's public address, for links in emails and payment callbacks
 *
 * The fallbacks exist so a deployment keeps working while it is renamed, and so a project created by the
 * Vercel Marketplace's Supabase integration works without renaming anything: that integration writes
 * `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `POSTGRES_URL` and friends.
 *
 * Pure and dependency-free on purpose: the browser bundle (`src/lib/runtime.ts`), both servers and
 * `vite.config.js` import it, so the same names mean the same thing everywhere. Never add a secret name to
 * a reader whose result can reach the browser — only `VITE_SUPABASE_URL` and
 * `VITE_SUPABASE_PUBLISHABLE_KEY` (and their public fallbacks) are ever given to a page.
 */

/** Ordered names per canonical variable. The first entry is the canonical one. */
export const ENV_NAMES = Object.freeze({
  dbType: ['VITE_DB_TYPE', 'DB_TYPE'],
  databaseUrl: ['DATABASE_URL', 'SUPABASE_DB_URL', 'POSTGRES_URL_NON_POOLING', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL'],
  supabaseUrl: ['VITE_SUPABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'],
  supabasePublishableKey: [
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_ANON_KEY',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  ],
  supabaseSecretKey: ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
  secretBoxKey: ['RWP_SECRET_BOX_KEY'],
  sessionSecret: ['SESSION_COOKIE_SECRET', 'JWT_SECRET', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'],
  siteUrl: ['SITE_URL'],
});

/**
 * Legacy name → canonical name, for the owner's "rename these in Vercel" checklist. Only names that are a
 * plain rename are listed: `JWT_SECRET` is its own variable on a non-Supabase engine, and the Marketplace
 * names are written by the integration itself, so renaming them would only be undone on the next sync.
 */
export const LEGACY_RENAMES = Object.freeze({
  DB_TYPE: 'VITE_DB_TYPE',
  SUPABASE_DB_URL: 'DATABASE_URL',
  SUPABASE_SERVICE_ROLE_KEY: 'SUPABASE_SECRET_KEY',
  VITE_SUPABASE_ANON_KEY: 'VITE_SUPABASE_PUBLISHABLE_KEY',
});

const text = (value) => (value === undefined || value === null ? '' : String(value).trim());

/** The first non-empty value among `names`, trimmed, or ''. */
export function envValue(env, names) {
  const source = env || {};
  for (const name of names) {
    const value = text(source[name]);
    if (value) return value;
  }
  return '';
}

/** Which name answered, for messages that tell an owner what to rename. '' when none did. */
export function envSource(env, names) {
  const source = env || {};
  return names.find((name) => text(source[name])) || '';
}

const isPostgresUrl = (value) => /^postgres(?:ql)?:\/\//i.test(value);
const isTransactionPooler = (value) => {
  try {
    return new URL(value).port === '6543';
  } catch {
    return false;
  }
};

/**
 * The direct PostgreSQL connection string this site holds, or ''.
 *
 * `DATABASE_URL` comes first. Only postgres:// URLs are offered (on SQLite/Turso `DATABASE_URL` is a
 * path or a libsql:// URL, which the Postgres driver cannot open), and a session-mode connection is
 * preferred over Supabase's transaction pooler (port 6543): DDL inside a transaction needs a session.
 * A pooler URL is still returned when it is the only one, because it is better than asking for a
 * password.
 */
export function databaseUrlFrom(env) {
  const candidates = ENV_NAMES.databaseUrl.map((name) => text((env || {})[name])).filter(isPostgresUrl);
  return candidates.find((value) => !isTransactionPooler(value)) || candidates[0] || '';
}

export const supabaseUrlFrom = (env) => envValue(env, ENV_NAMES.supabaseUrl);
/** The publishable key — skipping any value that is really a secret key, because this one reaches browsers. */
export function supabasePublishableKeyFrom(env) {
  for (const name of ENV_NAMES.supabasePublishableKey) {
    const value = text((env || {})[name]);
    if (value && !looksLikeSecretKey(value)) return value;
  }
  return '';
}
export const supabaseSecretKeyFrom = (env) => envValue(env, ENV_NAMES.supabaseSecretKey);
export const secretBoxKeyFrom = (env) => envValue(env, ENV_NAMES.secretBoxKey);

/** The raw engine name (`''` when unset — callers default it to `supabase`). */
export const dbTypeNameFrom = (env) => envValue(env, ENV_NAMES.dbType);

/**
 * The session-cookie signing key: `SESSION_COOKIE_SECRET`, then `JWT_SECRET`, then the Supabase secret key.
 * '' means "refuse the cookie", never "sign with something guessable".
 */
export const sessionSecretFrom = (env) => envValue(env, ENV_NAMES.sessionSecret);

const httpsOrigin = (host) => {
  const value = text(host).replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  return /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(value) ? `https://${value.toLowerCase()}` : '';
};

/**
 * The site's public origin for links it builds (emails, payment return URLs): `SITE_URL`, else Vercel's
 * production domain (`VERCEL_PROJECT_PRODUCTION_URL`, which follows a custom domain), else the deployment's
 * own `VERCEL_URL`. No trailing slash; '' when none is known.
 *
 * Only for *building* links. A server deciding which Host header to trust reads `SITE_URL` alone, because
 * pinning a Vercel host there would turn the site's custom domain into "another host".
 */
export function siteUrlFrom(env) {
  const source = env || {};
  const explicit = text(source.SITE_URL).replace(/\/+$/, '');
  if (explicit) return explicit;
  return httpsOrigin(source.VERCEL_PROJECT_PRODUCTION_URL) || httpsOrigin(source.VERCEL_URL);
}

/**
 * The Git repository Vercel deployed this site from, as an https URL, from its system variables
 * (`VERCEL_GIT_PROVIDER`, `VERCEL_GIT_REPO_OWNER`, `VERCEL_GIT_REPO_SLUG`); '' when they are missing or odd.
 */
export function gitRepositoryUrlFrom(env) {
  const source = env || {};
  const host = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }[text(source.VERCEL_GIT_PROVIDER).toLowerCase()];
  const owner = text(source.VERCEL_GIT_REPO_OWNER);
  const slug = text(source.VERCEL_GIT_REPO_SLUG);
  const part = /^[A-Za-z0-9_.-]{1,100}$/;
  return host && part.test(owner) && part.test(slug) ? `https://${host}/${owner}/${slug}` : '';
}

/**
 * True for a value that is a Supabase *secret* key whatever name it was found under: an `sb_secret_…` key,
 * or a legacy JWT whose payload says `"role": "service_role"`. A misfiled secret under a public fallback
 * name (a service key pasted into `SUPABASE_ANON_KEY`) must never be copied into a `VITE_` name.
 */
export function looksLikeSecretKey(value) {
  const key = text(value);
  if (/^sb_secret_/i.test(key)) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(globalThis.atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)));
    return String(json?.role || '') === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Fills the canonical *public* names from their fallbacks, in place, and returns which ones it filled.
 * Used by `vite.config.js` so a build on a Marketplace-provisioned project inlines the Supabase pair the
 * browser needs. Public values only — a secret is never copied into a `VITE_` name.
 */
export function fillPublicCanonicalEnv(env) {
  const filled = [];
  const fill = (name, value) => {
    if (value && !text(env[name]) && !looksLikeSecretKey(value)) {
      env[name] = value;
      filled.push(name);
    }
  };
  fill('VITE_SUPABASE_URL', supabaseUrlFrom(env));
  fill('VITE_SUPABASE_PUBLISHABLE_KEY', supabasePublishableKeyFrom(env));
  fill('VITE_DB_TYPE', dbTypeNameFrom(env) || (supabaseUrlFrom(env) ? 'supabase' : ''));
  return filled;
}
