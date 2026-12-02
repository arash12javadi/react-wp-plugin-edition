/**
 * Account emails sent by the site itself: registration confirmation, password reset and the "new user"
 * notice to administrators, worded under Settings → Emails (`src/lib/accountEmails.js`).
 *
 *   GET  /api/account/emails/status   can this site send them? (manage_options)
 *   POST /api/account/emails/test     one sample of a template to the signed-in administrator (manage_options)
 *   POST /api/account/register        create an account and email its confirmation link (public)
 *   POST /api/account/lost-password   email a reset link (public)
 *
 * Why the site sends them at all: Supabase Auth's own emails come from Supabase, in Supabase's wording,
 * with a supabase.co link — what a new customer of a client's site saw as "a raw confirmation link".
 * Here the site asks Supabase for the link *without* an email (the admin `generate_link` call, which needs
 * the service key) and mails its own template through Settings → Integrations → Email. The link opens
 * this site's `/auth/confirm`, which verifies the token and moves on to the page the owner chose.
 *
 * The two public routes are written so they never become an oracle or a relay:
 *   - same answer whether or not the address has an account (no enumeration);
 *   - the anti-bot check of Settings → Security (`guard`, supplied by the engine), a per-address and a
 *     per-connection throttle, and the server's own rate limiter in front;
 *   - links are built from a stored site address (`SITE_URL`, or the one Settings → Emails saved), never
 *     from the request's Host header, which a caller controls — a reset link pointing at another host is
 *     the classic way to steal a reset token.
 * When the site cannot send (sender left on Supabase, no service key, no mail settings, another database
 * engine) the answer is 409 with `fallback: true`, and the browser uses Supabase's own sign-up instead, so
 * a mail problem never stops people registering.
 *
 * Returns null for anything it does not own, like the other shared route modules.
 */
import { createHash } from 'node:crypto';
import { siteUrlFrom, supabaseSecretKeyFrom } from '../src/lib/envNames.js';
import {
  ACCOUNT_EMAILS_OPTION, ACCOUNT_EMAIL_RECIPIENTS_OPTION, AUTH_CONFIRM_PATH, MIN_PASSWORD_LENGTH, accountEmailDefinitions,
  normalizeAccountEmailSettings,
} from '../src/lib/accountEmails.js';
import { renderEmailTemplate } from '../src/lib/emailTemplate.js';
import { EMAIL_CONFIG_KEY, emailConfigFrom, isEmailConfigured } from './integrationConfig.mjs';
import { readIntegrationRows } from './integrationSettings.mjs';
import { sendMailWith } from './mailer.mjs';
import { openRow } from './sealedRows.mjs';

const STATUS_PATH = '/api/account/emails/status';
const TEST_PATH = '/api/account/emails/test';
const REGISTER_PATH = '/api/account/register';
const LOST_PASSWORD_PATH = '/api/account/lost-password';

export const ownsAccountEmailPath = (pathname) =>
  pathname === STATUS_PATH || pathname === TEST_PATH || pathname === REGISTER_PATH || pathname === LOST_PASSWORD_PATH;

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const json = (status, payload) => ({ status, body: { success: status < 400, ok: status < 400, ...payload } });
const fallback = (reason) => json(409, { fallback: true, error: reason });
const bearerToken = (headers = {}) => String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '');
const EMAIL_PATTERN = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[^\s@<>"',;]{2,63}$/;
const serviceKeyFrom = (env = {}) => supabaseSecretKeyFrom(env);

/** `https://example.com` (no path), or '' when the value is not a web origin. */
export const siteOrigin = (value) => {
  try {
    const url = new URL(str(value));
    return /^https?:$/.test(url.protocol) && url.hostname ? url.origin : '';
  } catch {
    return '';
  }
};

// Throttles. Per address, so one inbox cannot be flooded through this form; per connection, so one
// caller cannot walk a list of addresses. In memory: a restart forgets them, which is fine for minutes-long windows.
const WINDOW_MS = 15 * 60 * 1000;
const PER_ADDRESS = 3;
const PER_CONNECTION = 10;
const hits = new Map();
const throttled = (key, limit, now = Date.now()) => {
  const recent = (hits.get(key) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [entry, times] of hits) if (!times.some((time) => now - time < WINDOW_MS)) hits.delete(entry);
  }
  return false;
};
/** For tests. */
export const resetAccountEmailThrottle = () => hits.clear();
const hashed = (value) => createHash('sha256').update(String(value)).digest('hex').slice(0, 24);

/**
 * Reads options through PostgREST. Public names with the publishable key; private ones
 * (src/lib/privateOptions.js: the admin addresses) need `serviceKey`, and are simply absent without it.
 */
async function readOptions(config, names, fetchImpl, serviceKey = '') {
  const base = str(config.supabaseUrl).replace(/\/+$/, '');
  const key = str(serviceKey) || str(config.supabasePublishableKey);
  if (!base || !key) return {};
  const query = `option_name=in.(${names.map(encodeURIComponent).join(',')})`;
  const response = await fetchImpl(`${base}/rest/v1/options?select=option_name,option_value&${query}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  }).catch(() => null);
  if (!response?.ok) return {};
  const rows = await response.json().catch(() => []);
  return Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [row.option_name, row.option_value]));
}

/** The site's mail settings (Settings → Integrations → Email), opened. `config` is null with a reason. */
async function siteMailConfig(reader, env) {
  const rows = await readIntegrationRows([EMAIL_CONFIG_KEY], reader).catch((error) => ({ readable: false, error: error?.message || 'unreadable', settings: {} }));
  if (!rows.readable) return { config: null, reason: `The email settings could not be read. ${rows.error || ''}`.trim() };
  try {
    const config = emailConfigFrom(openRow(EMAIL_CONFIG_KEY, rows.settings[EMAIL_CONFIG_KEY], env));
    return isEmailConfigured(config)
      ? { config, reason: '' }
      : { config: null, reason: 'Email is not set up: fill in Settings → Integrations → Email.' };
  } catch (error) {
    return { config: null, reason: error instanceof Error ? error.message : 'The saved email credentials could not be opened.' };
  }
}

/** Everything a send needs, or the sentence that says what is missing. */
async function readiness(options) {
  const { config = {}, env = {}, fetchImpl = fetch } = options;
  const reader = {
    readSetting: options.readSetting,
    databaseUrl: config.databaseUrl,
    dbType: config.dbType,
    supabaseUrl: config.supabaseUrl,
    supabaseKey: config.supabasePublishableKey,
    env,
  };
  const optionsRow = await readOptions(
    config,
    [ACCOUNT_EMAILS_OPTION, ACCOUNT_EMAIL_RECIPIENTS_OPTION, 'site_title', 'admin_email', 'users_can_register'],
    fetchImpl,
    serviceKeyFrom(env),
  );
  const stored = normalizeAccountEmailSettings(optionsRow[ACCOUNT_EMAILS_OPTION]);
  const settings = { ...stored, admin_recipients: str(optionsRow[ACCOUNT_EMAIL_RECIPIENTS_OPTION]) || stored.admin_recipients };
  const supabase = (config.dbType || 'supabase') === 'supabase' && Boolean(str(config.supabaseUrl));
  const serviceKey = Boolean(serviceKeyFrom(env));
  const mail = supabase ? await siteMailConfig(reader, env) : { config: null, reason: '' };
  const origin = siteOrigin(siteUrlFrom(env)) || siteOrigin(settings.site_url);
  let reason = '';
  if (!supabase) reason = 'Account emails are sent by React-WP only on a Supabase site; this site uses another database engine, which has no email confirmation.';
  else if (!serviceKey) reason = 'SUPABASE_SECRET_KEY is not set on the server, so the site cannot ask Supabase for confirmation links. Supabase sends its own emails until it is.';
  else if (!mail.config) reason = mail.reason;
  else if (!origin) reason = 'The site address for email links is not saved. Open Settings → Emails on the live site and save once.';
  return {
    settings,
    siteTitle: str(optionsRow.site_title) || 'Your site',
    adminEmail: str(optionsRow.admin_email),
    registrationOpen: !['false', '0'].includes(str(optionsRow.users_can_register)),
    supabase,
    serviceKey,
    mail,
    origin,
    canSend: supabase && serviceKey && Boolean(mail.config) && Boolean(origin),
    reason,
  };
}

/** Asks Supabase Auth for a link without sending anything. Throws `{ status, code, message }` on refusal. */
async function generateLink(config, env, body, fetchImpl) {
  const base = str(config.supabaseUrl).replace(/\/+$/, '');
  const key = serviceKeyFrom(env);
  const response = await fetchImpl(`${base}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.msg || payload?.message || payload?.error_description || `Supabase Auth answered HTTP ${response.status}.`);
    error.status = response.status;
    error.code = payload?.error_code || payload?.code || '';
    throw error;
  }
  // GoTrue answers the link properties and the user flattened into one object (supabase-js splits them).
  const properties = payload?.properties && typeof payload.properties === 'object' ? payload.properties : payload;
  const user = payload?.user && typeof payload.user === 'object' ? payload.user : payload;
  return { properties, user };
}

const isExistingAccount = (error) => error?.status === 422 || /already\s+(been\s+)?registered|email_exists|user_already_exists/i.test(`${error?.code} ${error?.message}`);
const isUnknownAccount = (error) => error?.status === 404 || /user_not_found|not\s+found/i.test(`${error?.code} ${error?.message}`);

/** `https://site/auth/confirm?token_hash=…&type=…&next=…` */
const confirmLink = (origin, tokenHash, type, next) => {
  const url = new URL(AUTH_CONFIRM_PATH, origin);
  url.searchParams.set('token_hash', tokenHash);
  url.searchParams.set('type', type);
  if (next) url.searchParams.set('next', next);
  return url.toString();
};

const recipientsFrom = (list) => String(list || '').split(',').map((item) => item.trim()).filter((item) => EMAIL_PATTERN.test(item));

/** Renders and sends one account email. */
async function sendTemplate(state, id, to, values, buttonUrl) {
  const template = state.settings.templates[id];
  const message = renderEmailTemplate(template, values, {
    color: state.settings.color, footer: state.settings.footer, buttonUrl,
    logo: { url: state.settings.logo_url, width: state.settings.logo_width, alt: values.site_title },
  });
  await sendMailWith(state.mail.config, {
    to: Array.isArray(to) ? to : [to],
    subject: message.subject,
    html: message.html,
    text: message.text,
    fromName: state.settings.from_name || undefined,
  });
}

const baseValues = (state) => ({ site_title: state.siteTitle, site_url: state.origin });

/** Optional "someone registered" notice; never fails the registration. */
async function notifyAdministrators(state, account) {
  const template = state.settings.templates.admin_new_user;
  if (!template?.enabled) return;
  const to = recipientsFrom(state.settings.admin_recipients);
  if (!to.length && EMAIL_PATTERN.test(state.adminEmail)) to.push(state.adminEmail);
  if (!to.length) return;
  const usersUrl = `${state.origin}/admin?section=users`;
  await sendTemplate(state, 'admin_new_user', to, { ...baseValues(state), ...account, users_url: usersUrl }, usersUrl).catch(() => {});
}

const throttleAnswer = () => json(429, { error: 'Too many requests for this address. Wait a few minutes and try again.' });

async function register(options, state) {
  const { body = {}, config, env, fetchImpl = fetch, clientKey = '' } = options;
  const email = str(body.email).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const displayName = str(body.display_name).replace(/[\r\n<>]/g, '').slice(0, 80) || email.split('@')[0];
  if (!state.registrationOpen) return json(403, { error: 'This site is not accepting new accounts right now.' });
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return json(400, { error: 'Enter a valid email address.' });
  if (password.length < MIN_PASSWORD_LENGTH || password.length > 128) {
    return json(400, { error: `The password must be between ${MIN_PASSWORD_LENGTH} and 128 characters long.` });
  }
  if (throttled(`register:${hashed(email)}`, PER_ADDRESS) || (clientKey && throttled(`conn:${clientKey}`, PER_CONNECTION))) return throttleAnswer();

  const next = state.settings.redirects.confirm;
  let link;
  try {
    link = await generateLink(config, env, {
      type: 'signup', email, password, data: { display_name: displayName }, redirect_to: `${state.origin}${next || '/login'}`,
    }, fetchImpl);
  } catch (error) {
    // Same answer as a new account: whether an address is registered is not this form's to reveal.
    if (isExistingAccount(error)) return json(200, { sent: true, confirm: true, notice: state.settings.register_notice });
    if (error?.status === 400 || error?.status === 422) return json(400, { error: error.message });
    return fallback(`Supabase did not create the account: ${error?.message || 'unknown error'}`);
  }
  const user = { id: str(link.user?.id), email };
  const values = { ...baseValues(state), display_name: displayName, email };
  // Confirmation switched off in Supabase: the account is already confirmed and can sign in straight away.
  if (link.user?.email_confirmed_at || link.user?.confirmed_at) {
    await notifyAdministrators(state, { display_name: displayName, email });
    return json(200, { sent: false, confirm: false, user, redirect: state.settings.redirects.register });
  }
  const tokenHash = str(link.properties?.hashed_token);
  if (!tokenHash) return fallback('Supabase did not return a confirmation token.');
  const confirmUrl = confirmLink(state.origin, tokenHash, str(link.properties?.verification_type) || 'signup', next);
  if (state.settings.templates.confirm_signup.enabled) {
    try {
      await sendTemplate(state, 'confirm_signup', email, { ...values, confirm_url: confirmUrl }, confirmUrl);
    } catch (error) {
      return json(502, { error: `The account was created, but the confirmation email could not be sent: ${error?.message || 'unknown error'}. Ask the site owner to check Settings → Integrations → Email.`, user });
    }
  }
  await notifyAdministrators(state, { display_name: displayName, email });
  return json(200, { sent: state.settings.templates.confirm_signup.enabled, confirm: true, user, notice: state.settings.register_notice });
}

async function lostPassword(options, state) {
  const { body = {}, config, env, fetchImpl = fetch, clientKey = '' } = options;
  const email = str(body.email).toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return json(400, { error: 'Enter a valid email address.' });
  if (throttled(`reset:${hashed(email)}`, PER_ADDRESS) || (clientKey && throttled(`conn:${clientKey}`, PER_CONNECTION))) return throttleAnswer();
  const done = json(200, { sent: true, notice: state.settings.reset_notice });
  if (!state.settings.templates.reset_password.enabled) return fallback('The reset email is switched off under Settings → Emails, so Supabase sends its own.');
  const next = state.settings.redirects.reset || '/lost-password';
  let link;
  try {
    link = await generateLink(config, env, { type: 'recovery', email, redirect_to: `${state.origin}${next}` }, fetchImpl);
  } catch (error) {
    if (isUnknownAccount(error)) return done;
    return fallback(`Supabase did not create a reset link: ${error?.message || 'unknown error'}`);
  }
  const tokenHash = str(link.properties?.hashed_token);
  if (!tokenHash) return fallback('Supabase did not return a reset token.');
  const resetUrl = confirmLink(state.origin, tokenHash, str(link.properties?.verification_type) || 'recovery', next);
  const displayName = str(link.user?.user_metadata?.display_name) || email.split('@')[0];
  try {
    await sendTemplate(state, 'reset_password', email, { ...baseValues(state), display_name: displayName, email, reset_url: resetUrl }, resetUrl);
  } catch (error) {
    return json(502, { error: `The reset email could not be sent: ${error?.message || 'unknown error'}.` });
  }
  return done;
}

/** The signed-in caller's own address, for a test send. */
async function callerEmail(config, token, fetchImpl) {
  const base = str(config.supabaseUrl).replace(/\/+$/, '');
  const response = await fetchImpl(`${base}/auth/v1/user`, {
    headers: { apikey: str(config.supabasePublishableKey), Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (!response?.ok) return '';
  const user = await response.json().catch(() => ({}));
  return str(user?.email);
}

/**
 * @param {object} options
 * @param {string} options.method
 * @param {string} options.pathname
 * @param {object} options.headers    lowercased request headers (`authorization` for the admin routes)
 * @param {object} options.body       parsed JSON body
 * @param {object} options.config     runtime config: `dbType`, `supabaseUrl`, `supabasePublishableKey`, `databaseUrl`
 * @param {object} options.env        server environment (`SUPABASE_SECRET_KEY`, `SITE_URL`, `RWP_SECRET_BOX_KEY`)
 * @param {(key: string) => Promise<unknown>} [options.readSetting]  the engine's own `system_settings` reader
 * @param {(token: string) => Promise<{ok: boolean, status?: number, error?: string}>} [options.authorize]  manage_options check
 * @param {(form: string, ticket: string) => ({status: number, body: object, headers?: object} | null)} [options.guard]  anti-bot check
 * @param {string} [options.clientKey]  an opaque key for the caller's connection (hashed address), for the throttle
 * @param {typeof fetch} [options.fetchImpl]
 */
export async function handleAccountEmailRequest(options) {
  const { method, pathname, headers = {}, body = {}, config = {}, fetchImpl = fetch } = options;
  if (!ownsAccountEmailPath(pathname)) return null;
  if (method !== (pathname === STATUS_PATH ? 'GET' : 'POST')) return null;

  if (pathname === STATUS_PATH || pathname === TEST_PATH) {
    if (typeof options.authorize !== 'function') return json(501, { error: 'This host cannot check administrator permissions.' });
    const permission = await options.authorize(bearerToken(headers));
    if (!permission.ok) return json(permission.status || 403, { error: permission.error });
    const state = await readiness(options);
    if (pathname === STATUS_PATH) {
      return json(200, {
        sender: state.settings.sender,
        canSend: state.canSend,
        reason: state.reason,
        supabase: state.supabase,
        serviceKey: state.serviceKey,
        emailConfigured: Boolean(state.mail.config),
        emailReason: state.mail.config ? '' : state.mail.reason,
        siteUrl: state.origin,
        siteUrlFromEnv: Boolean(siteOrigin(options.env?.SITE_URL)),
      });
    }
    // Test: the template as stored (or as edited on screen, when the form sends it), to the caller.
    if (!state.mail.config) return json(409, { error: state.mail.reason || state.reason });
    const id = str(body.template);
    if (!accountEmailDefinitions[id]) return json(400, { error: 'Unknown email template.' });
    const to = await callerEmail(config, bearerToken(headers), fetchImpl);
    if (!to) return json(400, { error: 'Your account has no email address to send the test to.' });
    const draft = body.settings ? normalizeAccountEmailSettings(body.settings) : state.settings;
    const origin = state.origin || siteOrigin(body.siteUrl) || 'https://example.com';
    const sample = `${origin}${AUTH_CONFIRM_PATH}?token_hash=sample&type=test`;
    try {
      await sendTemplate({ ...state, settings: draft, origin }, id, to, {
        site_title: state.siteTitle, site_url: origin, display_name: 'Sample Person', email: to,
        confirm_url: sample, reset_url: sample, users_url: `${origin}/admin?section=users`,
      }, id === 'admin_new_user' ? `${origin}/admin?section=users` : sample);
    } catch (error) {
      return json(502, { error: error instanceof Error ? error.message : 'The test email could not be sent.' });
    }
    return json(200, { message: `A sample was sent to ${to}. Its button opens a sample page, not a real confirmation.` });
  }

  // Public routes.
  const form = pathname === REGISTER_PATH ? 'register' : 'lost_password';
  const blocked = typeof options.guard === 'function' ? options.guard(form, str(body.ticket)) : null;
  // `code` lets a form without a human check of its own (the floating login) fall back to Supabase's call.
  if (blocked) return { status: blocked.status, headers: blocked.headers, body: { success: false, ok: false, code: 'human_check', ...blocked.body } };
  const state = await readiness(options);
  if (state.settings.sender !== 'site') return fallback('Supabase sends account emails on this site.');
  if (!state.canSend) return fallback(state.reason);
  return pathname === REGISTER_PATH ? register(options, state) : lostPassword(options, state);
}
