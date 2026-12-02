/**
 * Account emails: what a new registration, a lost password and a new-account notice say, who sends them
 * and where their links lead. Settings → Emails edits it; `server/accountEmails.mjs` sends with it.
 *
 * Plain JavaScript shared by the browser and the server (see `emailTemplate.js` for why). Stored in the
 * `rwp_account_emails` option as JSON. `options` is readable by anyone, which is fine: nothing here is a
 * secret — the mail credentials stay in Settings → Integrations → Email (`system_settings`, sealed).
 *
 * Two senders:
 *   - `supabase` (the default, and the only choice on a site without the service key or mail settings):
 *     Supabase Auth sends its own emails. React-WP still decides where the links lead (`redirects`), and
 *     the screen offers each template as HTML to paste into Supabase → Authentication → Email Templates.
 *   - `site`: React-WP asks Supabase for the link without an email (the admin `generate_link` call, with
 *     the service key) and sends the template below through the site's own mail settings. The link opens
 *     this site (`/auth/confirm`), not a supabase.co address.
 */
import { mergeEmailTemplates, templateOverrides } from './emailTemplate.js';

export const ACCOUNT_EMAILS_OPTION = 'rwp_account_emails';
/**
 * Who gets the "new user" notice. Its own option, because `rwp_account_emails` is world-readable (the
 * public forms read their notices from it) and these are private addresses (src/lib/privateOptions.js).
 */
export const ACCOUNT_EMAIL_RECIPIENTS_OPTION = 'rwp_account_emails_recipients';

/** The page a confirmation or reset link opens on this site before it moves on to the chosen page. */
export const AUTH_CONFIRM_PATH = '/auth/confirm';

export const accountEmailDefinitions = Object.freeze({
  confirm_signup: Object.freeze({
    label: 'Confirm a new account',
    description: 'Sent to someone who has just registered. The button confirms their email address and signs them in.',
    recipient: 'The person who registered',
    placeholders: ['site_title', 'site_url', 'display_name', 'email', 'confirm_url'],
    buttonPlaceholder: 'confirm_url',
    supabaseTemplate: 'Confirm signup',
    defaults: Object.freeze({
      enabled: true,
      subject: 'Confirm your account on {site_title}',
      heading: 'Welcome to {site_title}',
      body: 'Hi {display_name},\n\nThanks for creating an account on {site_title}. Please confirm your email address to finish signing up.\n\nIf you did not create this account, you can ignore this email and nothing will happen.',
      button_label: 'Confirm my account',
    }),
  }),
  reset_password: Object.freeze({
    label: 'Reset a password',
    description: 'Sent from the "Forgot password?" screen. The button opens a page where a new password is chosen.',
    recipient: 'The person who asked for it',
    placeholders: ['site_title', 'site_url', 'display_name', 'email', 'reset_url'],
    buttonPlaceholder: 'reset_url',
    supabaseTemplate: 'Reset Password',
    defaults: Object.freeze({
      enabled: true,
      subject: 'Reset your password on {site_title}',
      heading: 'Choose a new password',
      body: 'Hi {display_name},\n\nSomeone asked to reset the password of the {site_title} account for {email}. If that was you, use the button below to choose a new one. The link works once and expires soon.\n\nIf you did not ask for this, ignore this email: your password stays as it is.',
      button_label: 'Choose a new password',
    }),
  }),
  admin_new_user: Object.freeze({
    label: 'New registration (to administrators)',
    description: 'Tells the site administrators that someone registered. Off by default.',
    recipient: 'The admin email under Settings → Site, or the addresses below',
    placeholders: ['site_title', 'site_url', 'display_name', 'email', 'users_url'],
    buttonPlaceholder: 'users_url',
    supabaseTemplate: '',
    defaults: Object.freeze({
      enabled: false,
      subject: '[{site_title}] New user registration',
      heading: 'New user registration',
      body: 'A new account was created on {site_title}.\n\nName: {display_name}\nEmail: {email}',
      button_label: 'Open Users',
    }),
  }),
});

export const accountEmailIds = Object.freeze(Object.keys(accountEmailDefinitions));

export const defaultAccountEmailSettings = Object.freeze({
  /** 'supabase' or 'site'. */
  sender: 'supabase',
  /** The name in the From line when the site sends. Empty: the name on the Email card. */
  from_name: '',
  /** Comma-separated addresses for the administrator notice. Empty: the admin email option. */
  admin_recipients: '',
  /**
   * This site's address, for the links in emails (`https://example.com`). Saved by Settings → Emails from the
   * address the administrator is using; `SITE_URL` on the server wins. Never taken from a request's Host header.
   */
  site_url: '',
  /** Colour of the email header and button. */
  color: '#2271b1',
  /** Logo at the top of every email: an https:// image address (empty: none) and its width in pixels. */
  logo_url: '',
  logo_width: 160,
  /** Small print under every email; {site_title} works here too. */
  footer: '{site_title}',
  /**
   * Where links lead. Same-site paths only ('/welcome', '/shop?tab=new'): a full address on another site
   * would turn this site's confirmation emails into an open redirect.
   *   confirm: after a confirmation link. Empty: the usual sign-in destination (Settings → Accounts).
   *   reset:   where the reset link opens. It must show the lost-password form, which /lost-password does.
   *   register: after registering when no confirmation is needed. Empty: the usual sign-in destination.
   */
  redirects: Object.freeze({ confirm: '', reset: '/lost-password', register: '' }),
  /** What the registration form says after a sign-up that needs confirming. {email} is the address. */
  register_notice: 'Account created. Check {email} for a confirmation link before signing in.',
  /** What the lost-password form says after a request. {email} is the address. */
  reset_notice: 'If an account exists for {email}, a link to choose a new password is on its way.',
  templates: Object.freeze({}),
});

/**
 * The shortest password a new or reset password may have, on every form and server route. Signing in
 * with an older, shorter password still works. Supabase enforces its own minimum too: set it to the same
 * value under Authentication → Providers → Email.
 */
export const MIN_PASSWORD_LENGTH = 8;

/** A same-site path, or '' when the value is not one (`//evil.example`, `/\evil.example`, `https://…`, `javascript:`). */
export function safeSitePath(value, fallback = '') {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  if (!/^\/(?![/\\])/.test(text) || /[\s<>"'`\\]/.test(text)) return fallback;
  return text.slice(0, 300);
}

/** `https://example.com` without a path, or ''. */
export function siteUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    return /^https?:$/.test(url.protocol) && url.hostname ? url.origin : '';
  } catch {
    return '';
  }
}

const text = (value, fallback, limit) => {
  const result = typeof value === 'string' ? value : '';
  return (result.trim() ? result : fallback).slice(0, limit);
};

/** The stored option (string or object) over the defaults. Never throws. */
export function normalizeAccountEmailSettings(stored) {
  let value = stored;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  if (!value || typeof value !== 'object') value = {};
  const defaults = defaultAccountEmailSettings;
  const redirects = value.redirects && typeof value.redirects === 'object' ? value.redirects : {};
  return {
    sender: value.sender === 'site' ? 'site' : 'supabase',
    from_name: text(value.from_name, '', 120).replace(/["<>\r\n]/g, ''),
    admin_recipients: text(value.admin_recipients, '', 500),
    site_url: siteUrl(value.site_url),
    color: /^#[0-9a-f]{6}$/i.test(String(value.color || '')) ? value.color : defaults.color,
    logo_url: /^https:\/\/[^\s"'<>]+$/i.test(String(value.logo_url || '').trim()) ? String(value.logo_url).trim().slice(0, 500) : '',
    logo_width: Math.min(400, Math.max(40, Math.round(Number(value.logo_width)) || defaults.logo_width)),
    footer: text(value.footer, defaults.footer, 300),
    redirects: {
      confirm: safeSitePath(redirects.confirm, ''),
      reset: safeSitePath(redirects.reset, defaults.redirects.reset),
      register: safeSitePath(redirects.register, ''),
    },
    register_notice: text(value.register_notice, defaults.register_notice, 500),
    reset_notice: text(value.reset_notice, defaults.reset_notice, 500),
    templates: mergeEmailTemplates(accountEmailDefinitions, value.templates),
  };
}

/** What is written to the option: the settings with only the template fields that differ from the defaults. */
export function serializeAccountEmailSettings(settings) {
  const normalized = { ...normalizeAccountEmailSettings(settings) };
  // Stored in ACCOUNT_EMAIL_RECIPIENTS_OPTION instead: this option is world-readable.
  delete normalized.admin_recipients;
  return JSON.stringify({ ...normalized, templates: templateOverrides(accountEmailDefinitions, normalized.templates) });
}

/** `{{ .ConfirmationURL }}`-style names Supabase's own templates understand, per placeholder. */
export const supabaseTemplateVariables = Object.freeze({
  confirm_url: '{{ .ConfirmationURL }}',
  reset_url: '{{ .ConfirmationURL }}',
  email: '{{ .Email }}',
  site_url: '{{ .SiteURL }}',
});
