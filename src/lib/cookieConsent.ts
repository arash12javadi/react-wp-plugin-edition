/**
 * Cookie consent: the visitor's choice, and the one question the rest of the app asks —
 * `hasConsent('analytics')`.
 *
 * Deliberately free of any database import, so lib/i18n.ts and lib/engagement.ts can ask it
 * whether they may remember something without pulling in the client. The administrator's settings
 * are pushed in by cookieConsentSettings.ts once they are read.
 *
 * The rules, in one place:
 *   - "necessary" is always allowed: the sign-in cookie (rwp_session), the sign-in token the
 *     browser keeps, and this choice itself. None of them can be switched off here.
 *   - The administrator switched the banner off  → everything is allowed (they have decided).
 *   - A choice exists for the current policy version → exactly that choice.
 *   - No choice yet, mode "opt-in" (default)     → nothing optional.
 *   - No choice yet, mode "notice"               → everything offered, unless the browser sends
 *     Global Privacy Control and the administrator honours it (default), which counts as "no".
 *   - Settings not read yet and no choice        → nothing optional. Failing closed costs a
 *     remembered language for a moment; failing open would load a tag before anyone was asked.
 */
import {
  CONSENT_COOKIE, MAX_CONSENT_DAYS, OPTIONAL_CATEGORIES, cleanChoice, consentSetCookie, cookieValue,
  encodeConsent, parseConsent,
} from './consentCookie.js';

export type ConsentCategory = 'preferences' | 'analytics' | 'marketing';
export type ConsentChoice = Record<ConsentCategory, boolean>;
export type ConsentMode = 'opt-in' | 'notice';
export type ConsentLayout = 'bar' | 'box' | 'modal';
export type ConsentPosition = 'bottom' | 'top' | 'bottom-left' | 'bottom-right';
export type ConsentTheme = 'light' | 'dark' | 'auto';
/** Which group the tracking scripts under Settings → SEO belong to; 'none' loads them for everyone. */
export type ConsentScriptsCategory = ConsentCategory | 'none';

export const consentCategories: ConsentCategory[] = [...OPTIONAL_CATEGORIES] as ConsentCategory[];

export interface CookieConsentSettings {
  cookie_consent_enabled: boolean;
  cookie_consent_mode: ConsentMode;
  cookie_consent_layout: ConsentLayout;
  cookie_consent_position: ConsentPosition;
  cookie_consent_theme: ConsentTheme;
  /** A #rrggbb colour for the buttons and toggles. */
  cookie_consent_accent: string;
  cookie_consent_title: string;
  cookie_consent_message: string;
  cookie_consent_accept_label: string;
  cookie_consent_reject_label: string;
  cookie_consent_customize_label: string;
  cookie_consent_save_label: string;
  /** A path on this site or an https address; empty hides the link. */
  cookie_consent_policy_url: string;
  cookie_consent_policy_label: string;
  /** The optional groups this site offers, in the order shown. */
  cookie_consent_categories: ConsentCategory[];
  cookie_consent_scripts_category: ConsentScriptsCategory;
  /** How long the choice is remembered. */
  cookie_consent_days: number;
  /** Raise it to ask every visitor again, for example after adding an analytics tool. */
  cookie_consent_version: number;
  /**
   * A floating "Cookie settings" button after the choice. Off: visitors get a text link above the footer
   * and signed-in people the dashboard's Cookies tab, so a choice can always be changed.
   */
  cookie_consent_reopen_button: boolean;
  cookie_consent_respect_gpc: boolean;
}

export const defaultCookieConsentSettings: CookieConsentSettings = {
  cookie_consent_enabled: true,
  cookie_consent_mode: 'opt-in',
  cookie_consent_layout: 'box',
  cookie_consent_position: 'bottom-left',
  cookie_consent_theme: 'auto',
  cookie_consent_accent: '#2563eb',
  cookie_consent_title: 'Your privacy on this site',
  cookie_consent_message: 'We use a small cookie to keep you signed in, and — only if you allow it — others to remember your language and to understand how the site is used. You can change your mind at any time.',
  cookie_consent_accept_label: 'Accept all',
  cookie_consent_reject_label: 'Only necessary',
  cookie_consent_customize_label: 'Choose',
  cookie_consent_save_label: 'Save my choice',
  cookie_consent_policy_url: '',
  cookie_consent_policy_label: 'Read our cookie policy',
  cookie_consent_categories: ['preferences', 'analytics'],
  cookie_consent_scripts_category: 'analytics',
  cookie_consent_days: 180,
  cookie_consent_version: 1,
  cookie_consent_reopen_button: false,
  cookie_consent_respect_gpc: true,
};

export const cookieConsentOptionNames = Object.keys(defaultCookieConsentSettings) as Array<keyof CookieConsentSettings>;

export const modeLabels: Record<ConsentMode, string> = {
  'opt-in': 'Ask first — nothing optional runs until the visitor says yes (GDPR / ePrivacy)',
  notice: 'Tell and allow — optional cookies run, and the visitor can say no (US-style opt-out)',
};
export const layoutLabels: Record<ConsentLayout, string> = {
  bar: 'Bar across the page',
  box: 'Box in a corner',
  modal: 'Centred dialog with the page dimmed',
};
export const positionLabels: Record<ConsentPosition, string> = {
  bottom: 'Bottom', top: 'Top', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right',
};
export const themeLabels: Record<ConsentTheme, string> = {
  auto: 'Match the visitor’s light or dark setting', light: 'Light', dark: 'Dark',
};
export const categoryLabels: Record<ConsentCategory, string> = {
  preferences: 'Preferences', analytics: 'Statistics', marketing: 'Marketing',
};
export const scriptsCategoryLabels: Record<ConsentScriptsCategory, string> = {
  analytics: 'Statistics — wait for the visitor’s yes',
  marketing: 'Marketing — wait for the visitor’s yes',
  preferences: 'Preferences — wait for the visitor’s yes',
  none: 'Always load them (not recommended where consent is required)',
};

export const textLimits = { title: 80, message: 600, label: 40 } as const;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  (typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback);

const toBoolean = (value: string | undefined, fallback: boolean) =>
  (value === undefined || value === '' ? fallback : value === 'true' || value === '1');

/** The same fail-on rule the server's switches use: only a clear "no" turns the banner off. */
const toSwitch = (value: string | undefined, fallback: boolean) =>
  (value === undefined || value === '' ? fallback : !/^(false|0|off|no)$/i.test(value.trim()));

const toNumber = (value: string | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.floor(parsed))) : fallback;
};

const text = (value: string | undefined, fallback: string, max: number) => {
  const trimmed = String(value ?? '').trim().slice(0, max);
  return trimmed || fallback;
};

/** Why a policy link is refused, or '' when it is fine. Never javascript: or data:. */
export const policyUrlProblem = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !/[\s\\]/.test(trimmed)) return '';
  try {
    return new URL(trimmed).protocol === 'https:' ? '' : 'Use a path on this site (such as /cookie-policy) or an https:// address.';
  } catch {
    return 'Use a path on this site (such as /cookie-policy) or an https:// address.';
  }
};

export const accentProblem = (value: string) => (/^#[0-9a-f]{6}$/i.test(value.trim()) ? '' : 'Use a six-digit colour such as #2563eb.');

export const normalizeCookieConsentSettings = (values: Record<string, string | undefined>): CookieConsentSettings => {
  const d = defaultCookieConsentSettings;
  const offered = values.cookie_consent_categories === undefined
    ? d.cookie_consent_categories
    : String(values.cookie_consent_categories).split(',').map((name) => name.trim())
      .filter((name): name is ConsentCategory => (consentCategories as string[]).includes(name))
      .filter((name, index, all) => all.indexOf(name) === index);
  const policy = (values.cookie_consent_policy_url || '').trim();
  const accent = (values.cookie_consent_accent || '').trim();
  return {
    cookie_consent_enabled: toSwitch(values.cookie_consent_enabled, d.cookie_consent_enabled),
    cookie_consent_mode: oneOf(values.cookie_consent_mode, ['opt-in', 'notice'], d.cookie_consent_mode),
    cookie_consent_layout: oneOf(values.cookie_consent_layout, ['bar', 'box', 'modal'], d.cookie_consent_layout),
    cookie_consent_position: oneOf(values.cookie_consent_position, ['bottom', 'top', 'bottom-left', 'bottom-right'], d.cookie_consent_position),
    cookie_consent_theme: oneOf(values.cookie_consent_theme, ['light', 'dark', 'auto'], d.cookie_consent_theme),
    cookie_consent_accent: accentProblem(accent) ? d.cookie_consent_accent : accent.toLowerCase(),
    cookie_consent_title: text(values.cookie_consent_title, d.cookie_consent_title, textLimits.title),
    cookie_consent_message: text(values.cookie_consent_message, d.cookie_consent_message, textLimits.message),
    cookie_consent_accept_label: text(values.cookie_consent_accept_label, d.cookie_consent_accept_label, textLimits.label),
    cookie_consent_reject_label: text(values.cookie_consent_reject_label, d.cookie_consent_reject_label, textLimits.label),
    cookie_consent_customize_label: text(values.cookie_consent_customize_label, d.cookie_consent_customize_label, textLimits.label),
    cookie_consent_save_label: text(values.cookie_consent_save_label, d.cookie_consent_save_label, textLimits.label),
    cookie_consent_policy_url: policyUrlProblem(policy) ? '' : policy,
    cookie_consent_policy_label: text(values.cookie_consent_policy_label, d.cookie_consent_policy_label, textLimits.label),
    cookie_consent_categories: offered,
    cookie_consent_scripts_category: oneOf(values.cookie_consent_scripts_category, ['preferences', 'analytics', 'marketing', 'none'], d.cookie_consent_scripts_category),
    cookie_consent_days: toNumber(values.cookie_consent_days, d.cookie_consent_days, 1, MAX_CONSENT_DAYS),
    cookie_consent_version: toNumber(values.cookie_consent_version, d.cookie_consent_version, 1, 999_999_999),
    cookie_consent_reopen_button: toBoolean(values.cookie_consent_reopen_button, d.cookie_consent_reopen_button),
    cookie_consent_respect_gpc: toSwitch(values.cookie_consent_respect_gpc, d.cookie_consent_respect_gpc),
  };
};

// --- The store ---------------------------------------------------------------------------------

export interface ConsentRecord {
  choice: ConsentChoice;
  version: number;
  at: number;
}

export interface ConsentState {
  settings: CookieConsentSettings;
  /** False until the administrator's settings have been read. */
  loaded: boolean;
  /** The visitor's choice under the current policy version, or null when they have not made one. */
  record: ConsentRecord | null;
  /** True after a first-load decision that needs the banner. Derived, kept here so React can subscribe. */
  needsChoice: boolean;
}

const none: ConsentChoice = { preferences: false, analytics: false, marketing: false };
const all: ConsentChoice = { preferences: true, analytics: true, marketing: true };

const readRecord = (): ConsentRecord | null => {
  if (typeof document === 'undefined') return null;
  const parsed = parseConsent(cookieValue(document.cookie, CONSENT_COOKIE));
  return parsed ? { choice: parsed.choice as ConsentChoice, version: parsed.version, at: parsed.at } : null;
};

const globalPrivacyControl = () => typeof navigator !== 'undefined'
  && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

const derive = (settings: CookieConsentSettings, loaded: boolean, stored: ConsentRecord | null): ConsentState => {
  // Once settings are known, a record from an older policy version is no record. Before that, the
  // record is trusted: it is the visitor's own latest word, and the alternative is a flash of
  // "not allowed" for someone who already said yes.
  const record = stored && (!loaded || stored.version === settings.cookie_consent_version) ? stored : null;
  return { settings, loaded, record, needsChoice: loaded && settings.cookie_consent_enabled && !record };
};

let stored: ConsentRecord | null = readRecord();
let state: ConsentState = derive(defaultCookieConsentSettings, false, stored);
const listeners = new Set<() => void>();

export const getConsentState = () => state;

export const subscribeConsent = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const publish = (next: ConsentState) => {
  state = next;
  listeners.forEach((listener) => listener());
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rwp:consent', { detail: { choice: consentChoice() } }));
  }
};

/** Called by cookieConsentSettings.ts once the options are read (and again after a save). */
export const setConsentSettings = (settings: CookieConsentSettings) => {
  stored = readRecord();
  publish(derive(settings, true, stored));
};

/** What is allowed right now, per group. */
export const consentChoice = (current: ConsentState = state): ConsentChoice => {
  const { settings, loaded, record } = current;
  if (loaded && !settings.cookie_consent_enabled) return all;
  const offered = (choice: ConsentChoice): ConsentChoice => (loaded
    ? Object.fromEntries(consentCategories.map((name) => [name, choice[name] && settings.cookie_consent_categories.includes(name)])) as ConsentChoice
    : choice);
  if (record) return offered(record.choice);
  if (!loaded) return none;
  if (settings.cookie_consent_mode === 'notice' && !(settings.cookie_consent_respect_gpc && globalPrivacyControl())) {
    return offered(all);
  }
  return none;
};

export const hasConsent = (category: ConsentCategory | 'necessary'): boolean =>
  category === 'necessary' || consentChoice()[category];

/**
 * Runs `callback` once `category` is allowed: now if it already is, otherwise the moment the visitor
 * allows it. Used for tracking scripts. Returns a function that cancels the wait.
 */
export const whenConsented = (category: ConsentCategory | 'none', callback: () => void): (() => void) => {
  if (category === 'none') {
    callback();
    return () => undefined;
  }
  let done = false;
  const check = () => {
    if (done || !state.loaded || !hasConsent(category)) return;
    done = true;
    unsubscribe();
    callback();
  };
  const unsubscribe = subscribeConsent(check);
  check();
  return () => { done = true; unsubscribe(); };
};

// --- Writing a choice --------------------------------------------------------------------------

const secureContext = () => typeof location !== 'undefined' && location.protocol === 'https:';

/** Cookies other tools set for the groups the visitor has just refused. Best effort, this host only. */
const strayCookies: Record<ConsentCategory, RegExp[]> = {
  preferences: [],
  analytics: [/^_ga($|_)/, /^_gid$/, /^_gat/, /^_hj/, /^_clck$/, /^_clsk$/, /^ajs_/, /^mp_/],
  marketing: [/^_fbp$/, /^_fbc$/, /^_gcl_/, /^_uet/, /^_ttp$/, /^IDE$/, /^test_cookie$/],
};

const expire = (name: string) => {
  const host = location.hostname;
  const parts = host.split('.');
  const domains = ['', host, ...Array.from({ length: Math.max(0, parts.length - 1) }, (_, index) => `.${parts.slice(index).join('.')}`)];
  domains.forEach((domain) => {
    document.cookie = `${name}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ''}`;
  });
};

/**
 * Forgets what a withdrawn group had stored. This reaches this site's own keys and the usual
 * analytics and advertising cookies on this host; a tag manager's own cleanup is its own business,
 * and a script that has already run stays loaded until the page is reloaded.
 */
export const purgeRefused = (choice: ConsentChoice) => {
  if (typeof document === 'undefined') return;
  const remove = (key: string) => { try { localStorage.removeItem(key); } catch { /* storage blocked */ } };
  if (!choice.preferences) remove('rwp_locale');
  if (!choice.analytics) remove('rwp_visitor');
  consentCategories.filter((name) => !choice[name]).forEach((name) => {
    document.cookie.split(';').map((part) => part.trim().split('=')[0]).filter(Boolean).forEach((cookie) => {
      if (strayCookies[name].some((rule) => rule.test(cookie))) expire(cookie);
    });
  });
};

/**
 * Records the choice. The server sets the cookie when there is one (a script-written cookie is cut
 * to seven days by Safari); otherwise the browser writes it, so a static host works the same way.
 */
export const saveConsent = async (requested: Partial<ConsentChoice>): Promise<ConsentRecord> => {
  const { settings } = state;
  const choice = cleanChoice(requested, settings.cookie_consent_categories) as ConsentChoice;
  let viaServer = false;
  try {
    const response = await fetch('/api/security/consent', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(choice),
    });
    viaServer = response.ok;
  } catch {
    viaServer = false;
  }
  const version = settings.cookie_consent_version;
  const written = readRecord();
  if (!viaServer || !written || written.version !== version) {
    document.cookie = consentSetCookie(encodeConsent({ version, choice }), settings.cookie_consent_days, { secure: secureContext() });
  }
  stored = readRecord() || { choice, version, at: Date.now() };
  purgeRefused(stored.choice);
  publish(derive(settings, true, stored));
  return stored;
};

export const acceptAll = () => saveConsent(all);
export const rejectOptional = () => saveConsent(none);

/** The page asks for the dialog again: the footer link, the small button, a plugin. */
export const openCookiePreferences = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rwp:consent-open'));
};

/** The links an administrator puts in a menu or the footer: <a href="#cookie-settings">. */
export const cookieSettingsHash = '#cookie-settings';
