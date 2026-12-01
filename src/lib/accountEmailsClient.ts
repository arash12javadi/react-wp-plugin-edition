/**
 * The browser half of Settings → Emails (account emails): loading and saving the option, the admin
 * status/test calls, and the two public calls the sign-up and lost-password forms make.
 *
 * The forms never depend on the site being able to send: `registerThroughSite` and
 * `requestResetThroughSite` answer `null` whenever the site does not send (Supabase sends, the route is
 * missing on this host, mail is not set up) and the form carries on with Supabase's own call, with the
 * redirect chosen here.
 */
import { client, getOption, updateOption } from './db';
import {
  ACCOUNT_EMAILS_OPTION, ACCOUNT_EMAIL_RECIPIENTS_OPTION, AUTH_CONFIRM_PATH, defaultAccountEmailSettings,
  normalizeAccountEmailSettings, serializeAccountEmailSettings,
} from './accountEmails.js';
import { fillPlaceholders } from './emailTemplate.js';
import { purgePageCacheQuietly } from './security';

export type AccountEmailSettings = ReturnType<typeof normalizeAccountEmailSettings>;
export type AccountEmailTemplate = AccountEmailSettings['templates'][string];

let cached: Promise<AccountEmailSettings> | null = null;

/**
 * The stored settings over the defaults. A read failure answers the defaults: a form must still work.
 * The admin recipients come from their own private option, which only a settings manager can read, so
 * only the admin screen's forced load asks for them; the public forms never need them.
 */
export const loadAccountEmailSettings = (force = false): Promise<AccountEmailSettings> => {
  if (!cached || force) {
    cached = Promise.all([
      getOption<string>(ACCOUNT_EMAILS_OPTION, ''),
      force ? getOption<string>(ACCOUNT_EMAIL_RECIPIENTS_OPTION, '').catch(() => '') : Promise.resolve(''),
    ])
      .then(([value, recipients]) => {
        const settings = normalizeAccountEmailSettings(value || {});
        return { ...settings, admin_recipients: String(recipients || '').trim() || settings.admin_recipients };
      })
      .catch(() => normalizeAccountEmailSettings(defaultAccountEmailSettings));
  }
  return cached;
};

export const saveAccountEmailSettings = async (settings: AccountEmailSettings): Promise<void> => {
  const saved = await updateOption(ACCOUNT_EMAILS_OPTION, serializeAccountEmailSettings(settings))
    && await updateOption(ACCOUNT_EMAIL_RECIPIENTS_OPTION, String(settings.admin_recipients || '').trim());
  if (!saved) throw new Error('The email settings could not be saved. Check that your role can manage settings.');
  cached = null;
  await purgePageCacheQuietly();
};

/** An absolute address on this site for a same-site path ('' → `fallback`). */
export const siteAddress = (path: string, fallback = '/login'): string =>
  `${window.location.origin}${path || fallback}`;

/** The text a form shows after a request, with `{email}` filled. */
export const accountNotice = (template: string, email: string): string => fillPlaceholders(template, { email });

const authorized = async (path: string, init: RequestInit = {}) => {
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Your session has expired. Sign in again.');
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...init.headers, Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error(`The server could not be reached for ${path}.`);
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(String(body.error || (response.status === 404
      ? 'This host has no account-email routes. Update the site, or run the Node server.'
      : `${path} returned HTTP ${response.status}.`)));
  }
  return body;
};

export interface AccountEmailStatus {
  sender: 'supabase' | 'site';
  canSend: boolean;
  reason: string;
  supabase: boolean;
  serviceKey: boolean;
  emailConfigured: boolean;
  emailReason: string;
  siteUrl: string;
  siteUrlFromEnv: boolean;
}

export const fetchAccountEmailStatus = async (): Promise<AccountEmailStatus> =>
  (await authorized('/api/account/emails/status')) as unknown as AccountEmailStatus;

export const sendAccountEmailTest = async (template: string, settings: AccountEmailSettings): Promise<string> => {
  const body = await authorized('/api/account/emails/test', {
    method: 'POST',
    body: JSON.stringify({ template, settings, siteUrl: window.location.origin }),
  });
  return String(body.message || 'Test sent.');
};

export interface SiteSendResult {
  /** The account needs confirming (an email was sent, or would have been). */
  confirm: boolean;
  notice: string;
  user: { id: string; email: string } | null;
  redirect: string;
}

/**
 * POSTs one public form. `null` means "the site does not send these here": the caller falls back to
 * Supabase. An `Error` is a real refusal (bad address, throttled, mail failed) to show the visitor.
 */
const publicCall = async (
  path: string, payload: Record<string, unknown>, { fallbackOnHumanCheck = false } = {},
): Promise<Record<string, unknown> | null> => {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return null;
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  // No route (a host without it answers 404 or the SPA's HTML), or the route says the site does not send.
  if (!body || response.status === 404 || response.status === 405 || body.fallback === true) return null;
  // A form with no human check of its own (the floating login) cannot earn a clearance ticket.
  if (fallbackOnHumanCheck && body.code === 'human_check' && response.status === 403) return null;
  if (!response.ok) throw new Error(String(body.error || `The request failed (HTTP ${response.status}).`));
  return body;
};

/** Registration through the site's own email, when Settings → Emails says the site sends. */
export async function registerThroughSite(
  input: { email: string; password: string; displayName: string; ticket: string },
  options: { fallbackOnHumanCheck?: boolean } = {},
): Promise<SiteSendResult | null> {
  const settings = await loadAccountEmailSettings();
  if (settings.sender !== 'site') return null;
  const body = await publicCall('/api/account/register', {
    email: input.email, password: input.password, display_name: input.displayName, ticket: input.ticket,
  }, options);
  if (!body) return null;
  const user = body.user && typeof body.user === 'object' ? body.user as { id?: string; email?: string } : null;
  return {
    confirm: body.confirm !== false,
    notice: accountNotice(String(body.notice || settings.register_notice), input.email),
    user: user?.id ? { id: String(user.id), email: String(user.email || input.email) } : null,
    redirect: String(body.redirect || ''),
  };
}

/** A reset link through the site's own email; `null` when Supabase should send it. */
export async function requestResetThroughSite(email: string, ticket: string, options: { fallbackOnHumanCheck?: boolean } = {}): Promise<string | null> {
  const settings = await loadAccountEmailSettings();
  if (settings.sender !== 'site') return null;
  const body = await publicCall('/api/account/lost-password', { email, ticket }, options);
  if (!body) return null;
  return accountNotice(String(body.notice || settings.reset_notice), email);
}

/** Where Supabase's own emails should send people, with the same choices. */
export async function supabaseRedirects(): Promise<{ confirm: string; reset: string }> {
  const settings = await loadAccountEmailSettings();
  return {
    confirm: siteAddress(settings.redirects.confirm, '/login'),
    reset: siteAddress(settings.redirects.reset, '/lost-password'),
  };
}

export { AUTH_CONFIRM_PATH };
