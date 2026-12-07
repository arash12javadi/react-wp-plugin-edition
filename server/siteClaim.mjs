/**
 * The two signed tokens behind `[react_wp_auto_installer]`, and the Deploy-button URL it opens.
 *
 * The flow has three places and no shared database:
 *
 *   1. **react-wp.com** (the platform). A signed-in visitor names a site. The platform answers a *launch
 *      ticket* — `{ email, projectName }`, signed, valid 7 days — and the Vercel Deploy-button URL for a
 *      project of that name. `projectName` carries a random suffix, so the new site's `*.vercel.app` host
 *      cannot be guessed and belongs to this one launch.
 *   2. **Vercel** clones the template, provisions Supabase through the Marketplace integration and deploys.
 *   3. **The new site.** The visitor pastes its URL back on react-wp.com, which checks the host against the
 *      ticket and hands out a *claim link*: `https://<site>/?rwp_claim=<token>`, where the token is
 *      `{ email, site }` signed, valid 24 hours. The new site's First-Run Setup verifies it with the public
 *      key every React-WP build carries (`BUILT_IN_PUBLIC_KEY` in server/licenseCrypto.mjs) and makes that
 *      email its administrator — so whoever opens the fresh deployment first cannot take it over, and the
 *      new site never has to call react-wp.com.
 *
 * Both tokens are signed with the platform's licence signing key (`PLUGIN_LICENSE_PRIVATE_KEY`), which is
 * what a React-WP build already trusts. Each payload starts with its own fixed prefix (`rwp-site-claim-v1|`,
 * `rwp-launch-ticket-v1|`), which no licence payload starts with, so a signature made for one purpose can
 * never be accepted for another. Neither token carries a secret: both are a signed statement of an email and
 * an address, which is all the URL they travel in should hold.
 */
import { randomBytes } from 'node:crypto';
import { signPayload, verifyPayload } from './licenseCrypto.mjs';

export const CLAIM_PREFIX = 'rwp-site-claim-v1|';
export const TICKET_PREFIX = 'rwp-launch-ticket-v1|';
export const OWNER_PREFIX = 'rwp-site-owner-v1|';
export const CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
export const TICKET_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const isEmail = (value) => /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(value);

const encode = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const decode = (text) => {
  try {
    return JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

/** `https://host[:port]` of an https URL (http only for localhost, for local testing), or ''. */
export function siteOriginOf(value) {
  try {
    const url = new URL(str(value));
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return '';
    if (url.username || url.password) return '';
    return url.origin;
  } catch {
    return '';
  }
}

/**
 * A Vercel project name from what the visitor typed: lower-case letters, digits and single hyphens, at most
 * 40 characters before the suffix, never empty.
 */
export function slugifyProjectName(name) {
  const slug = str(name)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'react-wp-site';
}

/** The slug plus a 6-character random suffix, so the deployment's host is unguessable. */
export function launchProjectName(name, random = () => randomBytes(4).toString('hex').slice(0, 6)) {
  return `${slugifyProjectName(name)}-${random()}`;
}

/**
 * Does the site the visitor pasted belong to this launch? Its host must be the project's own Vercel
 * address: `<project>.vercel.app`, or one of the longer forms Vercel gives a taken name or a single
 * deployment (`<project>-<team>.vercel.app`, `<project>-<hash>-<team>.vercel.app`).
 */
export function hostMatchesProject(siteUrl, projectName) {
  const origin = siteOriginOf(siteUrl);
  const project = str(projectName).toLowerCase();
  if (!origin || !/^[a-z0-9-]{3,60}$/.test(project)) return false;
  const host = new URL(origin).hostname;
  if (!host.endsWith('.vercel.app')) return false;
  const label = host.slice(0, -'.vercel.app'.length);
  return !label.includes('.') && (label === project || label.startsWith(`${project}-`));
}

/** A GitHub repository as the https URL the Deploy button wants, from `owner/name` or a github.com URL. */
export function templateRepositoryUrl(value) {
  const text = str(value).replace(/\.git$/i, '').replace(/\/+$/, '');
  const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text);
  if (short) return `https://github.com/${short[1]}/${short[2]}`;
  try {
    const url = new URL(text);
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || parts.length < 2) return '';
    if (!parts.slice(0, 2).every((part) => /^[A-Za-z0-9_.-]+$/.test(part))) return '';
    return `https://github.com/${parts[0]}/${parts[1]}`;
  } catch {
    return '';
  }
}

/** The Marketplace store the Deploy button provisions: a Supabase project through Vercel's integration. */
export const SUPABASE_STORE = Object.freeze([{ type: 'integration', integrationSlug: 'supabase', productSlug: 'supabase' }]);

/** Vercel integration ids look like `oac_…` (or `icfg_…` for a configuration). */
export const isIntegrationId = (value) => /^(?:oac|icfg)_[A-Za-z0-9]{6,64}$/.test(str(value));

/** The Vercel Deploy-button URL for one launch. Every value is encoded; nothing secret goes in it. */
export function deployButtonUrl({ templateRepo, projectName, integrationIds = '' }) {
  const repository = templateRepositoryUrl(templateRepo);
  if (!repository) throw new Error('The template repository is not a GitHub repository (owner/name or https://github.com/owner/name).');
  const params = [
    `repository-url=${encodeURIComponent(repository)}`,
    `project-name=${encodeURIComponent(projectName)}`,
    `repository-name=${encodeURIComponent(projectName)}`,
    `stores=${encodeURIComponent(JSON.stringify(SUPABASE_STORE))}`,
  ];
  const ids = str(integrationIds).split(',').map(str).filter(isIntegrationId);
  if (ids.length) params.push(`integration-ids=${encodeURIComponent(ids.join(','))}`);
  return `https://vercel.com/new/clone?${params.join('&')}`;
}

const signed = (prefix, payload, privateKey) => {
  const body = encode(payload);
  return `${body}.${signPayload(`${prefix}${body}`, privateKey)}`;
};

const opened = (prefix, token, publicKey) => {
  const text = str(token);
  const dot = text.lastIndexOf('.');
  if (dot <= 0 || text.length > 4096) return { ok: false, error: 'malformed' };
  const body = text.slice(0, dot);
  const verdict = verifyPayload(`${prefix}${body}`, text.slice(dot + 1), publicKey);
  if (verdict === 'no-key') return { ok: false, error: 'no-key' };
  if (verdict !== 'ok') return { ok: false, error: 'bad-signature' };
  const payload = decode(body);
  return payload && typeof payload === 'object' ? { ok: true, payload } : { ok: false, error: 'malformed' };
};

/**
 * The launch ticket the platform gives the visitor's browser when they press Launch.
 * @param {{ email?: string, projectName?: string, now?: number, privateKey?: string }} [options]
 */
export function signLaunchTicket({ email, projectName, title = '', now = Date.now(), privateKey } = {}) {
  if (!isEmail(str(email))) throw new Error('A launch needs a confirmed email address.');
  return signed(TICKET_PREFIX, { v: 1, email: str(email).toLowerCase(), project: str(projectName), title: str(title).slice(0, 120), exp: now + TICKET_TTL_MS }, privateKey);
}

/**
 * Opens a launch ticket for the signed-in visitor `email`. `{ ok, projectName }` or `{ ok: false, error }`.
 * @param {string} ticket
 * @param {{ email?: string, now?: number, publicKey?: string }} [options]
 * @returns {{ ok: true, projectName: string, title: string, error?: undefined } | { ok: false, error: string, projectName?: undefined }}
 */
export function verifyLaunchTicket(ticket, { email, now = Date.now(), publicKey } = {}) {
  const result = opened(TICKET_PREFIX, ticket, publicKey);
  if (!result.ok) return { ok: false, error: 'This launch could not be verified. Start a new launch.' };
  const { payload } = result;
  if (!(Number(payload.exp) > now)) return { ok: false, error: 'This launch is more than 7 days old. Start a new launch.' };
  if (str(payload.email) !== str(email).toLowerCase()) return { ok: false, error: 'This launch was started by another account. Sign in with that account, or start a new launch.' };
  return { ok: true, projectName: str(payload.project), title: str(payload.title) };
}

const isBcrypt = (value) => /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(str(value));

/**
 * The platform's answer to a new site asking "who is my owner?" (automatic launches only). Its own prefix, so it can
 * never be used as a setup link: it carries a bcrypt hash of the generated password, and whoever triggers the setup
 * cannot choose or learn the password.
 * @param {{ email?: string, site?: string, title?: string, passwordHash?: string, centralUrl?: string, githubAppInstallUrl?: string, now?: number, privateKey?: string }} [options]
 */
export function signSiteOwner({ email, site, title = '', passwordHash, centralUrl = '', githubAppInstallUrl = '', now = Date.now(), privateKey } = {}) {
  const origin = siteOriginOf(site);
  if (!origin || !isEmail(str(email)) || !isBcrypt(passwordHash)) throw new Error('An owner answer needs an https address, an email and a password hash.');
  const payload = { v: 1, email: str(email).toLowerCase(), site: origin, ph: str(passwordHash), title: str(title).slice(0, 120), exp: now + 10 * 60_000 };
  if (siteOriginOf(centralUrl)) payload.central = siteOriginOf(centralUrl);
  if (/^https:\/\/github\.com\/apps\/[A-Za-z0-9-]+(?:\/installations\/new)?\/?$/.test(str(githubAppInstallUrl))) payload.githubApp = str(githubAppInstallUrl);
  return signed(OWNER_PREFIX, payload, privateKey);
}

/**
 * @param {string} token
 * @param {{ siteOrigin?: string, now?: number, publicKey?: string }} [options]
 * @returns {{ email: string, title: string, passwordHash: string, central: string, githubApp: string } | null}
 */
export function verifySiteOwner(token, { siteOrigin, now = Date.now(), publicKey } = {}) {
  const result = opened(OWNER_PREFIX, token, publicKey);
  if (!result.ok) return null;
  const { payload } = result;
  const own = siteOriginOf(siteOrigin);
  if (!(Number(payload.exp) > now) || !own || str(payload.site) !== own || !isEmail(str(payload.email)) || !isBcrypt(payload.ph)) return null;
  return { email: str(payload.email), title: str(payload.title), passwordHash: str(payload.ph), central: str(payload.central), githubApp: str(payload.githubApp) };
}

/**
 * The claim token a new site's First-Run Setup accepts. Optional public hints ride along, signed.
 * @param {{ email?: string, site?: string, centralUrl?: string, githubAppInstallUrl?: string, now?: number, privateKey?: string }} [options]
 */
export function signSiteClaim({ email, site, title = '', centralUrl = '', githubAppInstallUrl = '', now = Date.now(), privateKey } = {}) {
  const origin = siteOriginOf(site);
  if (!origin) throw new Error('The site address must be an https:// address.');
  if (!isEmail(str(email))) throw new Error('A claim needs a confirmed email address.');
  const payload = { v: 1, email: str(email).toLowerCase(), site: origin, exp: now + CLAIM_TTL_MS };
  if (str(title)) payload.title = str(title).slice(0, 120);
  if (siteOriginOf(centralUrl)) payload.central = siteOriginOf(centralUrl);
  if (/^https:\/\/github\.com\/apps\/[A-Za-z0-9-]+(?:\/installations\/new)?\/?$/.test(str(githubAppInstallUrl))) payload.githubApp = str(githubAppInstallUrl);
  return signed(CLAIM_PREFIX, payload, privateKey);
}

/**
 * Verifies a claim on the new site. `siteOrigin` is the origin the request reached: a claim made for
 * another address is refused, so a link cannot be replayed against a different fresh deployment.
 * @param {string} token
 * @param {{ siteOrigin?: string, now?: number, publicKey?: string }} [options]
 * @returns {{ ok: true, claim: { email: string, site: string, title: string, central: string, githubApp: string, expiresAt: number }, error?: undefined }
 *   | { ok: false, error: string, claim?: undefined }}
 */
export function verifySiteClaim(token, { siteOrigin, now = Date.now(), publicKey } = {}) {
  const result = opened(CLAIM_PREFIX, token, publicKey);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error === 'no-key'
        ? 'This build has no public key to check the setup link with.'
        : 'This setup link is not valid. Open react-wp.com, then use "Finish setup" on your launch to get a new one.',
    };
  }
  const { payload } = result;
  if (!(Number(payload.exp) > now)) return { ok: false, error: 'This setup link has expired (links last 24 hours). Get a new one from "Finish setup" on react-wp.com.' };
  const own = siteOriginOf(siteOrigin);
  if (!own || str(payload.site) !== own) return { ok: false, error: `This setup link was made for ${str(payload.site) || 'another site'}, not for ${own || 'this address'}. Open the link on the address it was made for.` };
  if (!isEmail(str(payload.email))) return { ok: false, error: 'This setup link names no email address.' };
  return {
    ok: true,
    claim: { email: str(payload.email), site: own, title: str(payload.title), central: str(payload.central), githubApp: str(payload.githubApp), expiresAt: Number(payload.exp) },
  };
}
