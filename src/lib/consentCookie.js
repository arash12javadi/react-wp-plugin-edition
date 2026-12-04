/**
 * The visitor's cookie choice, as it is written into the `rwp_consent` cookie. Shared by
 * server.mjs (which sets the cookie, so browsers that cap script-written cookies, Safari first of
 * all, still keep it for its full lifetime) and the browser (which reads it, and writes it itself
 * where no server answers). Plain JS so Node can import it.
 *
 * What the cookie is: a preference, not a credential. It is readable by script on purpose (the page
 * has to know the choice before it loads an analytics tag) and carries nothing that identifies
 * anyone: {format version, policy version, which optional groups were allowed, when}.
 *
 *   1.<policy version>.<mask>.<unix seconds>      e.g.  1.3.3.1733270000
 *
 * mask: preferences = 1, analytics = 2, marketing = 4. "Necessary" is always on and has no bit.
 *
 * The policy version is the administrator's "ask everyone again" switch: a record made under an
 * older version is treated as no record at all (see Settings → Cookies & Privacy).
 */

export const CONSENT_COOKIE = 'rwp_consent';

/** The groups a visitor can switch. "necessary" is not one of them. */
export const OPTIONAL_CATEGORIES = ['preferences', 'analytics', 'marketing'];

const bits = { preferences: 1, analytics: 2, marketing: 4 };

/** Browsers cap a cookie's lifetime at about 400 days; staying under it keeps the date honest. */
export const MAX_CONSENT_DAYS = 395;

const pattern = /^1\.(\d{1,9})\.([0-7])\.(\d{9,12})$/;

/** @param {Record<string, boolean>} choice */
export const maskOf = (choice) => OPTIONAL_CATEGORIES.reduce((mask, name) => (choice?.[name] === true ? mask | bits[name] : mask), 0);

/** @param {number} mask */
export const choiceOf = (mask) => Object.fromEntries(OPTIONAL_CATEGORIES.map((name) => [name, (mask & bits[name]) !== 0]));

/**
 * @param {{ version: number, choice: Record<string, boolean>, at?: number }} record
 * @returns {string} the cookie's value
 */
export const encodeConsent = ({ version, choice, at = Date.now() }) =>
  `1.${Math.max(1, Math.floor(version) || 1)}.${maskOf(choice)}.${Math.floor(at / 1000)}`;

/**
 * Reads a cookie value. Anything that is not exactly this format is "no record", so a tampered or
 * foreign cookie can only ever cost the visitor a second look at the banner.
 * @param {string | undefined | null} raw
 * @returns {{ version: number, choice: Record<string, boolean>, at: number } | null}
 */
export const parseConsent = (raw) => {
  const match = pattern.exec(String(raw || '').trim());
  if (!match) return null;
  return { version: Number(match[1]), choice: choiceOf(Number(match[2])), at: Number(match[3]) * 1000 };
};

/**
 * The value of one cookie in a `Cookie` header or `document.cookie` string.
 * @param {string | undefined | null} header
 * @param {string} name
 */
export const cookieValue = (header, name) => {
  for (const part of String(header || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try { return decodeURIComponent(rest.join('=')); } catch { return ''; }
    }
  }
  return '';
};

/**
 * Whether a `Cookie` header holds any cookie other than the consent record. The page cache uses
 * this: a request with a session (or anything else personal) must never be answered from a shared
 * cache, but a visitor whose only cookie is their cookie choice sees exactly the page everyone else
 * does, so it must not cost them the cache.
 * @param {string | undefined | null} header
 */
export const hasPersonalCookie = (header) => String(header || '')
  .split(';')
  .some((part) => {
    const name = part.trim().split('=')[0];
    return name !== '' && name !== CONSENT_COOKIE;
  });

/**
 * The Set-Cookie header for a record. Not HttpOnly (script reads it); SameSite=Lax; Secure whenever
 * the connection is, so it is never sent in the clear on a site that has HTTPS.
 * @param {string} value
 * @param {number} days
 * @param {{ secure?: boolean }} [options]
 */
export const consentSetCookie = (value, days, { secure = false } = {}) => {
  const seconds = Math.min(MAX_CONSENT_DAYS, Math.max(1, Math.floor(days) || 1)) * 86_400;
  return [`${CONSENT_COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax', `Max-Age=${seconds}`, ...(secure ? ['Secure'] : [])].join('; ');
};

/**
 * What a request may ask for, cut down to what this site offers: a group the administrator has not
 * switched on can never be recorded as granted, whatever the request says.
 * @param {unknown} input
 * @param {string[]} offered
 */
export const cleanChoice = (input, offered) => {
  const body = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
  return Object.fromEntries(OPTIONAL_CATEGORIES.map((name) => [name, offered.includes(name) && body[name] === true]));
};
