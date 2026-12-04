import { client, describeDbError, tryGetClient } from './db';
import {
  accentProblem, cookieConsentOptionNames, getConsentState, normalizeCookieConsentSettings, policyUrlProblem, setConsentSettings,
  type CookieConsentSettings,
} from './cookieConsent';

/**
 * Settings → Cookies & Privacy: the cookie_consent_* rows in the public `options` table. They are
 * public on purpose — the banner has to know what to say before anyone is signed in — and only
 * manage_options can write them (options RLS). A missing row means the default, so a site that
 * has not run the migration shows the banner as designed.
 *
 * Three of them (enabled, days, version, categories) are also read by server.mjs
 * (server/middleware/securitySettings.mjs) to set the consent cookie and to decide whether the
 * tracking scripts may be written into the HTML.
 */

let pending: Promise<CookieConsentSettings> | null = null;

/**
 * Reads the options once per page load. A failed read keeps the defaults — the banner is part of
 * the page, and must never be the reason it does not load.
 */
export const loadCookieConsentSettings = (): Promise<CookieConsentSettings> => {
  if (pending) return pending;
  pending = (async () => {
    const supabase = tryGetClient();
    if (!supabase) {
      setConsentSettings(getConsentState().settings);
      return getConsentState().settings;
    }
    const { data, error } = await supabase
      .from('options')
      .select('option_name,option_value')
      .in('option_name', cookieConsentOptionNames);
    if (error) {
      console.warn(`Cookie settings could not be loaded (${describeDbError(error)}); the defaults are used.`);
      setConsentSettings(getConsentState().settings);
      return getConsentState().settings;
    }
    const values = Object.fromEntries((data || []).map((row) => [row.option_name as string, row.option_value as string]));
    const settings = normalizeCookieConsentSettings(values);
    setConsentSettings(settings);
    return settings;
  })();
  return pending;
};

/** Reads them again, bypassing the once-per-load cache: the settings screen wants what is saved now. */
export const reloadCookieConsentSettings = () => {
  pending = null;
  return loadCookieConsentSettings();
};

const serialize = (settings: CookieConsentSettings): Array<{ option_name: string; option_value: string }> =>
  cookieConsentOptionNames.map((name) => {
    const value = settings[name];
    return { option_name: name, option_value: Array.isArray(value) ? value.join(',') : String(value) };
  });

export const saveCookieConsentSettings = async (next: CookieConsentSettings): Promise<CookieConsentSettings> => {
  const accent = accentProblem(next.cookie_consent_accent);
  if (accent) throw new Error(`The colour was not saved: ${accent}`);
  const policy = policyUrlProblem(next.cookie_consent_policy_url);
  if (policy) throw new Error(`The policy link was not saved: ${policy}`);

  // Round-trip through the same reader the public site uses, so what is stored is what is shown.
  const clean = normalizeCookieConsentSettings(
    Object.fromEntries(serialize(next).map((row) => [row.option_name, row.option_value])),
  );
  const rows = serialize(clean);
  const { data, error } = await client.from('options').upsert(rows).select('option_name');
  if (error) throw new Error(`The settings were not saved: ${describeDbError(error)}`);
  // RLS refuses the write without an error and returns no rows.
  if ((data?.length ?? 0) < rows.length) {
    throw new Error('The settings were not saved: changing options needs the manage_options capability, and your role does not have it.');
  }
  setConsentSettings(clean);
  return clean;
};
