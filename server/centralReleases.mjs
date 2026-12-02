/**
 * The platform's public release API: the one place that talks to GitHub on behalf of every site, shortcode and
 * download button, so nobody else ever learns the repository's name.
 *
 *   GET /api/releases                  the newest stable releases (`?limit=1..30`, default 10; `?channel=beta`
 *                                      adds pre-releases) as JSON: tag, version, title, date, notes, commit,
 *                                      a changelog link and a download link on *this* server
 *   GET /api/releases/<tag>            one release, same shape
 *   GET /api/releases/<tag>/download   the release's core package (a ZIP, `plugins/` left out) with its
 *                                      SHA-256 in `X-RWP-SHA256`
 *
 * Rules this file keeps:
 *   - **No GitHub in an answer.** No repository name, no `github.com` URL, no token, no archive URL. A tag is
 *     only ever accepted when it equals one of the tags just read from the release list, so nothing a caller
 *     sends reaches a GitHub URL.
 *   - **Public by default.** A release list and a core package are what a shortcode on a public page prints and
 *     what a site that holds no token downloads. `RWP_CENTRAL_PUBLIC_DOWNLOADS=off` makes the download require
 *     one of the platform's update tokens (the list stays public).
 *   - **Cheap.** The release list is cached by the caller (`cachedReleases` in `centralUpdates.mjs`); commit
 *     details are kept per tag for good (a tag does not move), and a built package is kept for ten minutes
 *     (two at most) so a burst of downloads costs one GitHub fetch and one zip.
 *
 * Plain ESM with no `node:` imports: it is bundled into the Vercel function with `centralUpdates.mjs`.
 */
import { isChannelRelease } from './githubReleases.mjs';
import { compareVersions } from './versions.mjs';
import { buildCoreReleaseZip } from './releasePackage.mjs';

export const RELEASES_PATH = '/api/releases';

export const RELEASE_LIST_DEFAULT = 10;
export const RELEASE_LIST_MAX = 30;

const PACKAGE_CACHE_MS = 10 * 60 * 1000;
const PACKAGE_CACHE_ENTRIES = 2;
const COMMIT_CACHE_ENTRIES = 200;
const GITHUB_API = 'https://api.github.com';

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');
const hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** `v1.2.3` style tags and nothing else: the only shape a path segment may have. */
const TAG = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** tag -> { sha, message } — kept per repository and tag; a tag does not move. */
const commits = new Map();

/** tag -> { at, bytes, sha256, filename } and an in-flight build per tag. */
const packages = new Map();
const building = new Map();

/** Forgets every remembered commit and package. For tests. */
export const clearReleaseApiCache = () => {
  commits.clear();
  packages.clear();
  building.clear();
};

/** The route this path is, or null: `{ kind: 'list' }`, `{ kind: 'one', tag }` or `{ kind: 'download', tag }`. */
export const releasesRouteFrom = (pathname) => {
  const path = trimmed(String(pathname ?? '')).replace(/\/+$/, '');
  if (path === RELEASES_PATH) return { kind: 'list' };
  if (!path.startsWith(`${RELEASES_PATH}/`)) return null;
  const parts = path.slice(RELEASES_PATH.length + 1).split('/');
  let tag = '';
  try {
    tag = decodeURIComponent(parts[0] || '');
  } catch {
    return { kind: 'invalid' };
  }
  if (parts.length === 1) return { kind: 'one', tag };
  if (parts.length === 2 && parts[1] === 'download') return { kind: 'download', tag };
  return null;
};

/** The origin this answer's links point at: the host's own, else the one pinned in the environment, else none. */
const originOf = (origin, env) => {
  // The pinned origin wins over the Host header, which a caller controls.
  const given = trimmed(env?.RWP_PUBLIC_ORIGIN) || trimmed(origin);
  if (!given) return '';
  try {
    const url = new URL(given);
    return url.protocol === 'https:' || (url.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) ? url.origin : '';
  } catch {
    return '';
  }
};

/**
 * The page a visitor reads a release's notes on. `RWP_RELEASES_PAGE_URL` names a public page of the platform's
 * own site (one that prints the release shortcodes) and the tag becomes its fragment; without it the link is
 * the release's own JSON on this server, which is still this server and never GitHub.
 */
const changelogFor = (tag, origin, env) => {
  const page = trimmed(env?.RWP_RELEASES_PAGE_URL);
  if (/^https:\/\//i.test(page)) {
    try {
      const url = new URL(page);
      url.hash = tag;
      return url.href;
    } catch {
      // fall through to the JSON page
    }
  }
  return `${origin}${RELEASES_PATH}/${encodeURIComponent(tag)}`;
};

/** A release as the public may see it. Reads only the fields it names, so nothing GitHub-shaped can leak. */
export const publicReleaseOf = (release, { origin = '', env = {}, commit = null, sha256 = '' } = {}) => {
  const tag = trimmed(release?.tag) || `v${trimmed(release?.version)}`;
  return {
    tag,
    version: trimmed(release?.version),
    title: trimmed(release?.title),
    released: trimmed(release?.released),
    notes: Array.isArray(release?.notes) ? release.notes.map((line) => String(line)).slice(0, 40) : [],
    commit: commit?.sha ? commit.sha.slice(0, 12) : (/^[0-9a-f]{7,40}$/i.test(trimmed(release?.commit)) ? trimmed(release.commit).slice(0, 12) : ''),
    commit_message: commit?.message || '',
    prerelease: release?.prerelease === true,
    critical: release?.critical === true,
    changelog_url: changelogFor(tag, origin, env),
    download_url: `${origin}${RELEASES_PATH}/${encodeURIComponent(tag)}/download`,
    sha256,
  };
};

/**
 * The commit a tag points at, read from GitHub once per tag. Best effort: a failure costs only the commit line
 * of that one release, never the list.
 */
async function commitOf({ repo, token, tag, fetchImpl }) {
  const key = `${repo.toLowerCase()}@${tag}`;
  if (commits.has(key)) return commits.get(key);
  try {
    const response = await fetchImpl(`${GITHUB_API}/repos/${repo}/commits/${encodeURIComponent(tag)}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'react-wp',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const sha = trimmed(data?.sha);
    if (!/^[0-9a-f]{7,40}$/i.test(sha)) return null;
    const value = { sha, message: trimmed(data?.commit?.message).split('\n')[0].slice(0, 200) };
    if (commits.size >= COMMIT_CACHE_ENTRIES) commits.delete(commits.keys().next().value);
    commits.set(key, value);
    return value;
  } catch {
    return null;
  }
}

/** The newest releases a channel may offer, newest first. Pure. */
export const newestReleases = (releases, { channel = 'stable', limit = RELEASE_LIST_DEFAULT } = {}) => {
  const seen = new Set();
  return (Array.isArray(releases) ? releases : [])
    .filter((release) => isChannelRelease(release, channel) && release.version)
    .sort((a, b) => compareVersions(b.version, a.version) || (Date.parse(b.released || 0) || 0) - (Date.parse(a.released || 0) || 0))
    .filter((release) => {
      if (seen.has(release.version)) return false;
      seen.add(release.version);
      return true;
    })
    .slice(0, limit);
};

/**
 * The public list: the newest `limit` releases of a channel, each with its commit and its links. Used by the
 * route above and by the SaaS installer plugin's own `GET releases`, so a shortcode and an API client read the
 * same thing. `repo` and `token` are used to read commits and are never part of the answer.
 *
 * @param {{ releases: any[], repo: string, token?: string, channel?: 'stable'|'beta', limit?: number, origin?: string, env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, now?: number }} input
 */
export async function releaseListView({ releases, repo, token = '', channel = 'stable', limit = RELEASE_LIST_DEFAULT, origin = '', env = {}, fetchImpl = fetch, now = Date.now() }) {
  const base = originOf(origin, env);
  const chosen = newestReleases(releases, { channel, limit: Math.min(Math.max(Number(limit) || RELEASE_LIST_DEFAULT, 1), RELEASE_LIST_MAX) });
  return Promise.all(chosen.map(async (release) => publicReleaseOf(release, {
    origin: base,
    env,
    commit: await commitOf({ repo, token, tag: release.tag, fetchImpl }),
    sha256: cachedPackage(release.tag, now)?.sha256 || '',
  })));
}

const cachedPackage = (tag, now) => {
  const hit = packages.get(tag);
  return hit && now - hit.at < PACKAGE_CACHE_MS ? hit : null;
};

async function packageFor({ config, tag, fetchImpl, now }) {
  const hit = cachedPackage(tag, now);
  if (hit) return hit;
  if (building.has(tag)) return building.get(tag);
  const pending = (async () => {
    const built = await buildCoreReleaseZip({ repo: config.repo, token: config.githubToken || '', version: tag, fetchImpl });
    if (!built.ok) {
      const error = new Error(built.error || 'The release package could not be built.');
      error.status = built.status || 502;
      throw error;
    }
    const entry = {
      at: now,
      bytes: built.bytes,
      filename: built.filename,
      sha256: hex(await globalThis.crypto.subtle.digest('SHA-256', built.bytes)),
    };
    while (packages.size >= PACKAGE_CACHE_ENTRIES) packages.delete(packages.keys().next().value);
    packages.set(tag, entry);
    return entry;
  })().finally(() => building.delete(tag));
  building.set(tag, pending);
  return pending;
}

const json = (status, body, headers = {}) => ({
  status,
  headers: { 'Cache-Control': status === 200 ? 'public, max-age=60' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*', ...headers },
  body,
});

/**
 * Answers one request to the release API, or returns null for a path that is not this API's.
 *
 * @param {{
 *   pathname: string, method?: string, query?: Record<string, string>, config: any, env?: Record<string, string | undefined>,
 *   origin?: string, headers?: any, authorize?: (input: { headers: any, config: any }) => { ok: boolean, status?: number, error?: string },
 *   getReleases: () => Promise<{ releases: any[], repo: string, stale?: boolean }>,
 *   fetchImpl?: typeof fetch, now?: number,
 * }} input
 */
export async function handleReleasesRequest({
  pathname, method = 'GET', query = {}, config, env = {}, origin = '', headers = {}, authorize = null, getReleases, fetchImpl = fetch, now = Date.now(),
}) {
  const route = releasesRouteFrom(pathname);
  if (!route) return null;
  if (!config?.enabled) return null;
  const verb = String(method).toUpperCase();
  if (verb !== 'GET' && verb !== 'HEAD') return json(405, { error: 'Method not allowed. The release list and downloads are GET requests.' });
  if (!config.repo) return json(503, { error: 'This server publishes no releases yet.' });
  const base = originOf(origin, env);
  try {
    if (route.kind === 'invalid') return json(400, { error: 'That is not a release tag.' });
    const channel = trimmed(query?.channel).toLowerCase() === 'beta' ? 'beta' : 'stable';
    const asked = Number.parseInt(trimmed(query?.limit), 10);
    const limit = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), RELEASE_LIST_MAX) : RELEASE_LIST_DEFAULT;
    const listed = await getReleases();
    // Beta tags are always resolvable for a single release or a download; the list obeys the channel.
    const all = newestReleases(listed.releases, { channel: 'beta', limit: RELEASE_LIST_MAX });
    const view = async (release) => (await releaseListView({
      releases: [release], repo: config.repo, token: config.githubToken || '', channel: 'beta', limit: 1, origin, env, fetchImpl, now,
    }))[0];

    if (route.kind === 'list') {
      const releases = await releaseListView({ releases: listed.releases, repo: config.repo, token: config.githubToken || '', channel, limit, origin, env, fetchImpl, now });
      return json(200, {
        label: 'React-WP releases',
        channel,
        checked_at: new Date(now).toISOString(),
        stale: listed.stale === true,
        latest_tag: releases[0]?.tag || '',
        releases,
      });
    }

    // A single release and a download: the tag must equal one of the tags just read.
    const wanted = trimmed(route.tag);
    if (!TAG.test(wanted)) return json(404, { error: 'No such release.' });
    const release = all.find((item) => item.tag === wanted || item.version === wanted.replace(/^v/i, ''));
    if (!release) return json(404, { error: 'No such release.' });
    if (route.kind === 'one') return json(200, { release: await view(release) });

    if (config.publicDownloads === false) {
      const auth = typeof authorize === 'function' ? authorize({ headers, config }) : { ok: false, status: 403, error: 'Downloads need an update token.' };
      if (!auth.ok) return json(auth.status || 403, { error: auth.error || 'Downloads need an update token.' });
    }
    const pkg = await packageFor({ config, tag: release.tag, fetchImpl, now });
    return {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${pkg.filename}"`,
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'X-RWP-SHA256': pkg.sha256,
        ETag: `"${pkg.sha256}"`,
      },
      body: verb === 'HEAD' ? new Uint8Array(0) : pkg.bytes,
    };
  } catch (error) {
    // The detail (repository, token, rate limit) goes to this server's log, never into the answer.
    const status = Number.isInteger(error?.status) ? error.status : 502;
    console.error(`release API failed (${status}): ${error instanceof Error ? error.message : String(error)}`);
    return json(status === 404 ? 502 : status >= 400 && status < 600 ? status : 502, {
      error: route.kind === 'download'
        ? 'The release package could not be prepared just now. Try again in a minute.'
        : 'The release list could not be read just now. Try again in a minute.',
    });
  }
}
