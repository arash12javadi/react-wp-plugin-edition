/**
 * The one place that builds a direct PostgreSQL connection.
 *
 * PostgREST cannot run DDL, so installing a plugin's schema, dropping it again and resetting the
 * site all need a real Postgres session. Two ways to get one, in this order:
 *
 *  1. The database URL in .env.local, read by server/env.mjs: the Supabase-specific `SUPABASE_DB_URL`
 *     first, then the generic `DATABASE_URL` the Setup Wizard's own `.env` block writes
 *     (server/installEnv.mjs and src/server/index.ts). This is what makes "Activate" a single click.
 *     Both names must be read — they are the same fact, and reading only `SUPABASE_DB_URL` is what
 *     made a wizard-installed site ask for a password it had already been given.
 *  2. A password or connection string sent with the request. The Setup Wizard has always worked
 *     this way, and it stays the fallback for hosts that will not keep the URL on disk.
 *
 * The password is never written to data/react-wp-config.json and never logged: describeDbError
 * below strips it out of driver messages, which quote the connection string on failure.
 */
import { Client } from 'pg';
import { databaseUrlFrom, dbTypeNameFrom } from '../src/lib/envNames.js';
import { pgConnectionString } from './pgConnection.mjs';

/** Substituted into a connection string copied from the Supabase dashboard, which ships placeholders. */
const fillPassword = (value, password) => value
  .replace(/\[(?:YOUR-)?PASSWORD\]/gi, encodeURIComponent(password))
  .replace(/<PASSWORD>/gi, encodeURIComponent(password));

/** The project ref out of https://<ref>.supabase.co, so a password alone is enough to connect. */
export const projectRefFromUrl = (supabaseUrl) => {
  const match = /^https?:\/\/([a-z0-9-]+)\.supabase\.(?:co|in)/i.exec(String(supabaseUrl || ''));
  return match ? match[1] : '';
};

/**
 * The connection string this server already holds, or ''.
 *
 * `DATABASE_URL` first, then `SUPABASE_DB_URL` and the Vercel Marketplace's `POSTGRES_URL*` names, with a
 * session-mode (port 5432) connection preferred over the transaction pooler (`databaseUrlFrom` in
 * src/lib/envNames.js). Read only for a Postgres/Supabase backend, because `DATABASE_URL` is also the
 * generic name a SQLite site fills with a file path — the same refusal server/integrationSettings.mjs
 * makes before it hands a URL to `pg`.
 */
function envConnectionString() {
  const type = dbTypeNameFrom(process.env).toLowerCase();
  if (type && type !== 'postgres' && type !== 'supabase') return '';
  return databaseUrlFrom(process.env);
}

/**
 * Resolves the connection string, or explains exactly what is missing. `body` may carry
 * connectionString / databaseUrl / dbPassword / projectRef, exactly like /api/install-schema.
 */
export function resolveConnectionString(body = {}, config = null) {
  const supplied = typeof body.connectionString === 'string' ? body.connectionString.trim()
    : typeof body.databaseUrl === 'string' ? body.databaseUrl.trim()
      : '';
  const password = typeof body.dbPassword === 'string' ? body.dbPassword : '';
  const projectRef = (typeof body.projectRef === 'string' && body.projectRef.trim())
    || projectRefFromUrl(config?.supabaseUrl);

  if (supplied) return { ok: true, url: fillPassword(supplied, password), source: 'request' };
  if (password) {
    if (!projectRef) {
      return {
        ok: false,
        status: 400,
        error: 'A database password was sent, but this site\'s Supabase project reference could not be worked out from its URL. Send a full connectionString instead.',
      };
    }
    return {
      ok: true,
      source: 'request',
      url: `postgres://postgres:${encodeURIComponent(password)}@db.${projectRef}.supabase.co:5432/postgres`,
    };
  }

  const fromEnv = envConnectionString();
  if (fromEnv) return { ok: true, url: fromEnv, source: 'env' };

  return {
    ok: false,
    status: 501,
    // Names both ways out, because "not configured" on its own sends people to the wrong file.
    error: 'This server has no database credentials. Either set SUPABASE_DB_URL (or DATABASE_URL) in .env.local and restart, or enter your Supabase database password in this dialog.',
  };
}

/** True when the server can connect without asking anyone for a password. */
export const hasStoredCredentials = () => Boolean(envConnectionString());

/**
 * Driver errors quote the connection string, password included. Anything that reaches a browser
 * or a log goes through here first.
 */
export function describeDbError(error, connectionString) {
  let message = error instanceof Error ? error.message : String(error ?? 'unknown database error');
  if (connectionString) {
    message = message.split(connectionString).join('<connection string>');
    const password = (() => {
      try {
        return decodeURIComponent(new URL(connectionString).password || '');
      } catch {
        return '';
      }
    })();
    if (password.length > 2) message = message.split(password).join('<password>');
  }
  if (/password authentication failed/i.test(message)) {
    return 'The database rejected that password. In Supabase this is the database password from Project Settings -> Database, not your Supabase account password and not the publishable key.';
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(message)) {
    return `The database host could not be resolved: ${message}. Check the project reference in the connection string.`;
  }
  if (/ETIMEDOUT|ECONNREFUSED/i.test(message)) {
    return `The database refused the connection: ${message}. Supabase direct connections use port 5432; if this host only allows pooled connections, use the pooler URL (port 6543) as SUPABASE_DB_URL (or DATABASE_URL).`;
  }
  return message;
}

/** How long Postgres waits on a transaction that has gone quiet before ending the session, in ms. */
const IDLE_IN_TRANSACTION_MS = 30000;

/**
 * Opens a connection, runs `work`, and always closes it. When `transaction` is set the work runs
 * inside begin/commit, so a schema that fails half way leaves nothing behind — the reason plugin
 * install and uninstall are all-or-nothing.
 */
export async function withClient(connectionString, work, { transaction = false, lockTimeoutMs = 0, idleSessionTimeoutMs = 0 } = {}) {
  const client = new Client({
    connectionString: pgConnectionString(connectionString),
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
    // DDL over a slow link plus shop_calculate's large body: the default of no timeout would
    // hang the request forever instead of reporting a failure.
    statement_timeout: 120000,
  });
  await client.connect();
  try {
    // A serverless function can be frozen or killed between two statements. The connection then stays
    // open with a transaction nobody will finish, and the locks it holds stop PostgREST from rebuilding
    // its schema cache (PGRST002) until someone terminates the backend by hand. Postgres ends such a
    // session itself once this runs out. A statement that is still executing is not "idle", so a long
    // schema.sql is unaffected. Ignored on a pooler that refuses SET.
    await client.query(`set idle_in_transaction_session_timeout = '${IDLE_IN_TRANSACTION_MS}'`).catch(() => {});
    if (lockTimeoutMs > 0) await client.query(`set lock_timeout = '${Math.floor(lockTimeoutMs)}'`).catch(() => {});
    // A session-level advisory lock outlives a transaction: a function frozen or killed while it holds one
    // leaves the lock taken until the backend goes away. Postgres ends a session that sits idle this long
    // (14+; refused and ignored on an older server), which releases the lock. A running statement is not idle.
    if (idleSessionTimeoutMs > 0) await client.query(`set idle_session_timeout = '${Math.floor(idleSessionTimeoutMs)}ms'`).catch(() => {});
    if (transaction) await client.query('begin');
    const result = await work(client);
    if (transaction) await client.query('commit');
    return result;
  } catch (error) {
    if (transaction) await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}
