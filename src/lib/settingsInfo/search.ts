import type { SettingInfoEntry, SettingsTabInfo } from './types';

/**
 * Smart search over the settings catalogue. No dependencies, runs in the browser as the person types.
 *
 * What "smart" means here:
 * - Case, accents and punctuation never matter ("e-mail" finds "email").
 * - Word endings never matter ("uploads", "uploading" and "upload" are one word).
 * - Half a word is enough ("capt" finds CAPTCHA), and one typo is forgiven ("captha").
 * - Everyday words find the technical setting: "password reset mail", "stop spam", "make it faster".
 * - The setting's name counts most, then its keywords, then its group and screen, then the explanation
 *   and the how-to steps, so a setting called "Cookies" beats one that merely mentions cookies.
 * - Every word of the question has to be found somewhere, or the result ranks below the ones that do.
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'for', 'to', 'in', 'on', 'at', 'is', 'are', 'my', 'me', 'i', 'do', 'does', 'can', 'how',
  'what', 'where', 'which', 'when', 'why', 'it', 'and', 'or', 'with', 'this', 'that', 'be', 'by', 'from', 'setting',
  'settings', 'option', 'options', 'want', 'need', 'make', 'get', 'use', 'using', 'change', 'set', 'turn',
  // Everything here is about the site, so the word says nothing about which setting is meant.
  'site', 'website', 'my site', 'please', 'show', 'enable', 'disable',
]);

/**
 * Groups of words that mean the same thing to a site owner. A query word expands to its whole group.
 * Stems are applied to both sides, so list the plain forms only.
 */
const SYNONYM_GROUPS: string[][] = [
  ['login', 'log in', 'sign in', 'signin', 'sign on', 'authentication', 'authenticate', 'logon'],
  ['logout', 'log out', 'sign out', 'signout'],
  ['register', 'registration', 'signup', 'sign up', 'join', 'create account', 'new account'],
  ['email', 'e-mail', 'mail', 'message', 'newsletter', 'smtp'],
  ['password', 'passcode', 'credential', 'passphrase'],
  ['spam', 'bot', 'robot', 'captcha', 'recaptcha', 'turnstile', 'honeypot', 'abuse', 'fake'],
  ['fast', 'faster', 'speed', 'performance', 'slow', 'cache', 'caching', 'quick', 'optimize', 'optimise', 'load time'],
  ['picture', 'image', 'photo', 'pic', 'img', 'thumbnail', 'graphic'],
  ['logo', 'brand', 'branding', 'identity'],
  ['icon', 'favicon', 'tab icon'],
  ['title', 'name', 'heading', 'headline'],
  ['tagline', 'slogan', 'subtitle', 'strapline'],
  ['search engine', 'seo', 'google', 'ranking', 'indexing', 'index', 'crawl', 'crawler', 'sitemap', 'robots'],
  ['analytics', 'tracking', 'tracker', 'statistics', 'stats', 'tag manager', 'gtm', 'pixel', 'script'],
  ['privacy', 'cookie', 'consent', 'gdpr', 'ccpa', 'banner'],
  ['language', 'locale', 'translation', 'translate', 'rtl', 'multilingual', 'persian', 'arabic'],
  ['backup', 'restore', 'export', 'import', 'download site', 'migrate', 'migration'],
  ['delete', 'remove', 'erase', 'wipe', 'reset', 'clear', 'purge'],
  ['permission', 'capability', 'role', 'access', 'allow', 'restrict', 'who can'],
  ['size', 'limit', 'maximum', 'max', 'quota', 'storage', 'disk', 'space'],
  ['upload', 'media', 'file', 'attachment'],
  ['comment', 'reply', 'discussion', 'moderation', 'approve'],
  ['like', 'heart', 'favourite', 'favorite', 'save', 'bookmark', 'follow', 'engagement', 'views', 'view count'],
  ['homepage', 'home page', 'front page', 'landing'],
  ['blog', 'post', 'article', 'news', 'feed'],
  ['session', 'remember me', 'stay signed in', 'expire', 'expiry', 'timeout', 'lifetime'],
  ['loading', 'preloader', 'splash', 'spinner', 'startup', 'loading screen'],
  ['toolbar', 'admin bar', 'admin toolbar', 'top bar'],
  ['github', 'git', 'deploy', 'deployment', 'vercel', 'publish', 'repository', 'repo'],
  ['rate limit', 'throttle', 'flood', 'ddos', 'too many requests', 'brute force'],
  ['compress', 'compression', 'gzip', 'brotli', 'bandwidth'],
  ['excerpt', 'summary', 'snippet', 'teaser'],
  ['menu', 'navigation', 'nav', 'link'],
  ['colour', 'color', 'theme', 'accent', 'palette'],
];

export const normalize = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9؀-ۿ]+/g, ' ')
    .trim();

/** A small suffix stripper: enough to make plurals and -ing/-ed forms meet, never to make words clash. */
export function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('sses')) return word.slice(0, -2);
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('es') && word.length > 4 && /(x|z|ch|sh|s)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

const words = (value: string): string[] => normalize(value).split(' ').filter(Boolean);

/** stem -> every stem that means the same thing. Built once. */
const synonymMap = (() => {
  const map = new Map<string, Set<string>>();
  for (const synonymGroup of SYNONYM_GROUPS) {
    const stems = [...new Set(synonymGroup.flatMap((phrase) => words(phrase).map(stem)))];
    for (const item of stems) {
      const bucket = map.get(item) || new Set<string>();
      // Only single-word synonyms expand a single word; a phrase such as "log in" is matched by its words.
      for (const other of synonymGroup) {
        const parts = words(other);
        if (parts.length === 1) bucket.add(stem(parts[0]));
      }
      map.set(item, bucket);
    }
  }
  return map;
})();

function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

interface QueryTerm {
  /** What was typed, stemmed. */
  stem: string;
  /** Stems of its synonyms. */
  related: string[];
}

export function parseQuery(query: string): QueryTerm[] {
  const typed = words(query);
  const meaningful = typed.filter((word) => !STOP_WORDS.has(word));
  // "turn on the settings" has nothing left once the filler goes: keep what was typed instead.
  return (meaningful.length ? meaningful : typed).map((word) => {
    const base = stem(word);
    return { stem: base, related: [...(synonymMap.get(base) || [])].filter((item) => item !== base) };
  });
}

/** How well one query word matches one word of the catalogue: 0 (not at all) to 1 (exactly). */
function wordScore(term: QueryTerm, candidate: string): number {
  const base = stem(candidate);
  if (base === term.stem) return 1;
  if (term.related.includes(base)) return 0.6;
  // Half a word: "capt" -> "captcha". Two letters are too few to mean anything.
  if (term.stem.length >= 3 && (base.startsWith(term.stem) || candidate.startsWith(term.stem))) return 0.8;
  // The other way round: "cookies" typed fully, "cookie" in the text is covered by the stem; longer words here.
  if (base.length >= 4 && term.stem.startsWith(base)) return 0.55;
  const limit = term.stem.length >= 8 ? 2 : term.stem.length >= 4 ? 1 : 0;
  if (limit && base.length >= 4 && editDistance(term.stem, base, limit) <= limit) return 0.5;
  return 0;
}

const FIELD_WEIGHT = { label: 10, keywords: 6, group: 4, tab: 3, summary: 3, steps: 1.5, tips: 1 } as const;
type Field = keyof typeof FIELD_WEIGHT;

export interface SettingResult {
  entry: SettingInfoEntry;
  tab: SettingsTabInfo;
  score: number;
  /** The query words that matched, for highlighting. */
  terms: QueryTerm[];
}

export interface TabResult {
  tab: SettingsTabInfo;
  score: number;
  terms: QueryTerm[];
}

function fieldWords(entry: SettingInfoEntry, tab: SettingsTabInfo | undefined): Record<Field, string[]> {
  return {
    label: words(entry.label),
    keywords: words((entry.keywords || []).join(' ')),
    group: words(entry.group),
    tab: words(`${tab?.label || ''}`),
    summary: words(entry.summary),
    steps: words((entry.steps || []).join(' ')),
    tips: words((entry.tips || []).join(' ')),
  };
}

/** The best weighted match of each query word in one setting's text: 0 where it does not appear. */
function bestPerTerm(terms: QueryTerm[], fields: Record<Field, string[]>): number[] {
  return terms.map((term) => {
    let best = 0;
    for (const field of Object.keys(FIELD_WEIGHT) as Field[]) {
      for (const candidate of fields[field]) {
        const quality = wordScore(term, candidate);
        if (quality) best = Math.max(best, quality * FIELD_WEIGHT[field]);
      }
    }
    return best;
  });
}

/**
 * Combines the per-word matches. A word found in few settings ("captcha") counts for more than one found in
 * most of them ("page"), and a setting that explains only part of the question ranks below every one that
 * explains all of it.
 */
function combine(best: number[], idf: number[], phrase: string, query: string): number {
  let total = 0;
  let found = 0;
  best.forEach((value, index) => {
    if (value > 0) found += 1;
    total += value * idf[index];
  });
  if (!found) return 0;
  const coverage = found / best.length;
  let score = total * coverage * coverage;
  const needle = normalize(query);
  if (needle && phrase.includes(needle)) score += 12;
  if (needle && phrase === needle) score += 20;
  return score;
}

const inverseFrequency = (rows: number[][], terms: QueryTerm[]): number[] =>
  terms.map((_, index) => {
    const df = rows.filter((row) => row[index] > 0).length;
    return Math.log(1 + (rows.length + 1) / (df + 1));
  });

export interface SearchOptions {
  /** The screens the person may open. Settings on other screens are not offered. */
  tabs: SettingsTabInfo[];
  entries: SettingInfoEntry[];
  limit?: number;
}

export interface SearchResults {
  settings: SettingResult[];
  tabs: TabResult[];
  terms: QueryTerm[];
}

export function searchSettings(query: string, { tabs, entries, limit = 12 }: SearchOptions): SearchResults {
  const terms = parseQuery(query);
  if (!terms.length) return { settings: [], tabs: [], terms };
  const tabById = new Map(tabs.map((tab) => [tab.id, tab]));

  const candidates = entries.filter((entry) => tabById.has(entry.tab));
  const rows = candidates.map((entry) => bestPerTerm(terms, fieldWords(entry, tabById.get(entry.tab))));
  const idf = inverseFrequency(rows, terms);

  const settings: SettingResult[] = [];
  candidates.forEach((entry, index) => {
    const score = combine(rows[index], idf, normalize(entry.label), query);
    if (score > 0) settings.push({ entry, tab: tabById.get(entry.tab)!, score, terms });
  });
  settings.sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label));

  const tabHits: TabResult[] = [];
  const tabRows = tabs.map((tab) => bestPerTerm(terms, { label: words(tab.label), keywords: [], group: [], tab: [], summary: words(tab.description), steps: [], tips: [] }));
  const tabIdf = inverseFrequency(tabRows, terms);
  tabs.forEach((tab, index) => {
    const score = combine(tabRows[index], tabIdf, normalize(tab.label), query);
    if (score > 0) tabHits.push({ tab, score, terms });
  });
  tabHits.sort((a, b) => b.score - a.score);

  return { settings: settings.slice(0, limit), tabs: tabHits.slice(0, 4), terms };
}

/** Splits text into plain and highlighted pieces for the words the query matched. */
export function highlightParts(text: string, terms: QueryTerm[]): Array<{ text: string; hit: boolean }> {
  if (!terms.length) return [{ text, hit: false }];
  return text.split(/(\s+|[^\p{L}\p{N}]+)/u).filter((part) => part !== '').map((part) => {
    const word = normalize(part);
    const hit = !!word && !word.includes(' ') && terms.some((term) => wordScore(term, word) >= 0.8);
    return { text: part, hit };
  });
}
