/**
 * The signed owner answer behind `[react_wp_auto_installer]`, and the Deploy-button URL it opens.
 *
 * The flow has three places:
 *
 *   1. **react-wp.com** (the platform). A signed-in visitor names a site. The platform records the launch
 *      (the visitor's confirmed email, the title, a bcrypt hash of a password it made; `rwp_provision_launches`)
 *      and answers the Vercel Deploy-button URL for a project of that name. `projectName` carries a random
 *      suffix, so the new site's `*.vercel.app` host cannot be guessed and belongs to this one launch.
 *   2. **Vercel** clones the template, provisions Supabase through the Marketplace integration and deploys.
 *   3. **The new site.** On its first visit its server asks the platform who its owner is
 *      (`GET auto-launch/owner?site=<own address>`). The answer is `{ email, site, password hash }` signed for
 *      that exact address and valid 10 minutes. The new site's First-Run Setup verifies it with the public key
 *      every React-WP build carries (`BUILT_IN_PUBLIC_KEY` in server/licenseCrypto.mjs) and makes that email its
 *      administrator with that hash, so whoever opens the fresh deployment first cannot choose or learn the
 *      password.
 *
 * The answer is signed with the platform's licence signing key (`PLUGIN_LICENSE_PRIVATE_KEY`), which is what a
 * React-WP build already trusts. Its payload starts with a fixed prefix (`rwp-site-owner-v1|`), which no licence
 * payload starts with, so a signature made for one purpose can never be accepted for another.
 */
import { randomBytes } from 'node:crypto';
import { signPayload, verifyPayload } from './licenseCrypto.mjs';

export const OWNER_PREFIX = 'rwp-site-owner-v1|';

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
 * Does this address belong to the launch? Its host must be the project's own Vercel address:
 * `<project>.vercel.app`, or one of the longer forms Vercel gives a taken name or a single deployment
 * (`<project>-<team>.vercel.app`, `<project>-<hash>-<team>.vercel.app`).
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

const isBcrypt = (value) => /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(str(value));

/**
 * The platform's answer to a new site asking "who is my owner?". It carries a bcrypt hash of the generated password,
 * so whoever triggers the setup cannot choose or learn the password.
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
