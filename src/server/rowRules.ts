/**
 * Row rules for the universal engine's `/api/db/query` (PostgreSQL, MySQL, SQLite).
 *
 * On Supabase the database itself decides who sees and changes which row (RLS in `supabase/schema.sql`).
 * These databases have no such policies, so this module is that copy: which rows a caller may read,
 * which columns are never returned, and which rows a write may touch. `authorizeRequest` in
 * `src/server/index.ts` still decides the capability a table needs; this decides the rows.
 *
 * Reads are narrowed inside the query where possible (so a `limit` still means "this many visible
 * rows") and checked again row by row afterwards. Writes are scoped by adding the owner column to the
 * filter, so a request aimed at someone else's row matches nothing.
 */
import type { DBAdapter, DbFilter, DbRow, DbValue } from '../lib/db/index';
import { hasCapability, type Capability, type UserRole } from '../lib/roles';
import { PRIVATE_OPTION_NAMES, isPrivateOption } from '../lib/privateOptions.js';

export interface Caller {
  id: string | null;
  role: UserRole | null;
}

export class RuleDenied extends Error {
  readonly status: 400 | 401 | 403;

  constructor(status: 400 | 401 | 403, message: string) {
    super(message);
    this.status = status;
  }
}

/** Tables any visitor may read in full (what the public site renders). */
const PUBLIC_TABLES = new Set(['categories', 'menus', 'theme_settings', 'plugins', 'rwp_translations', 'media', 'media_folders']);
/** Tables whose rows belong to someone: read and written through the rules below. */
export const OWNED_TABLES = new Set(['pages', 'posts', 'comments', 'media', 'profiles', 'profile_details', 'bookmarks']);
/** Tables the existing per-table rules in index.ts already cover (capability or platform-owner checks). */
const MANAGED_TABLES = new Set(['options', 'system_settings', 'rwp_users']);

const COMMENT_MAX_LENGTH = 10_000;

const can = (caller: Caller, capability: Capability): boolean => caller.role !== null && hasCapability(caller.role, capability);
/** Ids go into a PostgREST-style `or` string, so only plain id characters are accepted. */
const safeId = (caller: Caller): string | null => (caller.id && /^[A-Za-z0-9_-]{1,64}$/.test(caller.id) ? caller.id : null);

const asRows = (value: unknown): DbRow[] => (Array.isArray(value) ? value : value ? [value] : [])
  .filter((row): row is DbRow => Boolean(row) && typeof row === 'object');

// ---------------------------------------------------------------------------------------------------
// Reads

interface ReadPlan {
  /** The caller may not read this table at all. */
  deny?: RuleDenied;
  /** The caller can see no row, so the query is not run. */
  empty?: boolean;
  /** Equality conditions ANDed onto the caller's filter. */
  where?: Record<string, DbValue>;
  /** A disjunction ANDed onto the caller's filter (only when the caller sent none of their own). */
  or?: string;
  /** Extra negations ANDed onto the caller's filter. */
  not?: DbFilter['not'];
  /** The final say on each returned row. */
  visible?: (row: DbRow) => boolean;
  /** Columns `visible` reads, added to a narrowed column list and removed again before answering. */
  needs?: string[];
  /** Columns never returned to this caller. */
  strip?: string[];
}

function readPlan(table: string, caller: Caller): ReadPlan {
  const id = safeId(caller);
  const signedIn = Boolean(id);
  switch (table) {
    case 'pages':
    case 'posts': {
      if (can(caller, 'edit_others_posts')) return {};
      const visible = (row: DbRow) => row.status === 'published' || (signedIn && String(row.author_id ?? '') === id);
      return signedIn
        ? { or: `status.eq.published,author_id.eq.${id}`, visible, needs: ['status', 'author_id'] }
        : { where: { status: 'published' }, visible, needs: ['status', 'author_id'] };
    }
    case 'comments': {
      if (can(caller, 'moderate_comments')) return {};
      const visible = (row: DbRow) => row.status === 'approved' || (signedIn && String(row.author_id ?? '') === id);
      const strip = ['author_email'];
      return signedIn
        ? { or: `status.eq.approved,author_id.eq.${id}`, visible, needs: ['status', 'author_id'], strip }
        : { where: { status: 'approved' }, visible, needs: ['status', 'author_id'], strip };
    }
    case 'profiles':
    case 'profile_details': {
      if (can(caller, 'list_users')) return {};
      if (!signedIn) return { empty: true };
      return { where: { id: id! }, visible: (row) => String(row.id ?? '') === id, needs: ['id'] };
    }
    case 'bookmarks':
      if (!signedIn) return { empty: true };
      return { where: { user_id: id! }, visible: (row) => String(row.user_id ?? '') === id, needs: ['user_id'] };
    case 'options':
      if (can(caller, 'manage_options')) return {};
      return {
        not: [{ column: 'option_name', operator: 'in', value: [...PRIVATE_OPTION_NAMES] }],
        visible: (row) => !isPrivateOption(row.option_name),
        needs: ['option_name'],
      };
    case 'rwp_users':
      // Who may read it at all is decided in index.ts (list_users); nobody is ever sent a password hash.
      return { strip: ['password_hash'] };
    case 'system_settings':
      return {};
    default:
      if (PUBLIC_TABLES.has(table)) return {};
      if (can(caller, 'manage_options')) return {};
      return { deny: new RuleDenied(caller.role ? 403 : 401, `Reading "${table}" requires the manage_options capability.`) };
  }
}

/** ANDs equality conditions onto `where`; null when one contradicts what the caller asked for. */
function mergeWhere(current: Record<string, DbValue> | undefined, extra: Record<string, DbValue>): Record<string, DbValue> | null {
  const merged: Record<string, DbValue> = { ...(current ?? {}) };
  for (const [column, value] of Object.entries(extra)) {
    if (merged[column] !== undefined && String(merged[column]) !== String(value)) return null;
    merged[column] = value;
  }
  return merged;
}

/**
 * Runs a `select`/`selectOne` with the table's row rules. Returns exactly what the caller may see:
 * an array for `select`, a row or null for `selectOne`.
 */
export async function readWithRules(db: DBAdapter, action: 'select' | 'selectOne', table: string, filter: DbFilter, caller: Caller): Promise<unknown> {
  const plan = readPlan(table, caller);
  if (plan.deny) throw plan.deny;
  const none = action === 'select' ? [] : null;
  if (plan.empty) return none;

  const scoped: DbFilter = { ...filter };
  if (plan.where) {
    const where = mergeWhere(filter.where, plan.where);
    if (!where) return none;
    scoped.where = where;
  }
  if (plan.or && !filter.or?.trim()) scoped.or = plan.or;
  if (plan.not) scoped.not = [...(filter.not ?? []), ...plan.not];

  // A narrowed column list must still carry what the row check reads; those extras are removed again.
  const requested = filter.columns && filter.columns.trim() !== '*'
    ? filter.columns.split(',').map((column) => column.trim()).filter(Boolean)
    : null;
  const added = requested ? (plan.needs ?? []).filter((column) => !requested.includes(column)) : [];
  if (added.length) scoped.columns = [...requested!, ...added].join(',');

  const finish = (row: DbRow): DbRow => {
    const copy = { ...row };
    for (const column of [...added, ...(plan.strip ?? [])]) delete copy[column];
    return copy;
  };
  const keep = (row: DbRow) => !plan.visible || plan.visible(row);

  if (action === 'selectOne') {
    const row = await db.selectOne(table, scoped);
    return row && keep(row) ? finish(row) : null;
  }
  const rows = await db.select(table, scoped);
  return rows.filter(keep).map(finish);
}

// ---------------------------------------------------------------------------------------------------
// Writes

/** The filter a write arrived with, in either shape the client sends (see `writeFilter` in index.ts). */
function filterOf(body: Record<string, unknown>): DbFilter {
  const filter = body.filter as DbFilter | undefined;
  if (filter && typeof filter === 'object') return filter;
  const where = body.where as Record<string, DbValue> | undefined;
  return where && typeof where === 'object' ? { where } : {};
}

/** Narrows an update/delete to rows whose `column` is the caller. A conflicting filter matches nothing. */
function scopeTo(body: Record<string, unknown>, column: string, value: string): void {
  const filter = filterOf(body);
  const where = mergeWhere(filter.where, { [column]: value });
  // A contradiction (the caller named someone else's row) becomes a filter no row satisfies.
  body.filter = where ? { ...filter, where } : { ...filter, where: { ...(filter.where ?? {}), [column]: value }, in: { ...(filter.in ?? {}), [column]: [] } };
  delete body.where;
}

const deny = (message: string) => new RuleDenied(403, message);

/**
 * Every Custom HTML widget's code in a builder document (or a locale map of them): the copy of
 * `builder_html_fingerprint` in the page builder's schema, which runs code unsanitized.
 */
function htmlWidgetCode(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => htmlWidgetCode(item, found));
  else if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    if (node.type === 'html' && node.settings && typeof node.settings === 'object') {
      const settings = node.settings as Record<string, unknown>;
      const code = ['html', 'css', 'js', 'jsx'].map((key) => (typeof settings[key] === 'string' ? settings[key] : '')).join('');
      if (code) found.add(code);
    }
    Object.values(node).forEach((child) => htmlWidgetCode(child, found));
  }
  return found;
}

const parsedJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
};

/** Refuses new or changed Custom HTML code from anyone without manage_options (builder_guard_html on Supabase). */
async function guardHtmlWidgets(db: DBAdapter, table: string, action: string, body: Record<string, unknown>, rows: DbRow[], caller: Caller): Promise<void> {
  if (can(caller, 'manage_options')) return;
  const incoming = new Set<string>();
  rows.forEach((row) => {
    htmlWidgetCode(parsedJson(row.builder_data), incoming);
    htmlWidgetCode(parsedJson(row.builder_data_i18n), incoming);
  });
  if (!incoming.size) return;
  const existing = new Set<string>();
  if (action === 'update') {
    const current = await db.select(table, { ...filterOf(body), columns: 'builder_data,builder_data_i18n', limit: 500 }).catch(() => []);
    current.forEach((row) => {
      htmlWidgetCode(parsedJson(row.builder_data), existing);
      htmlWidgetCode(parsedJson(row.builder_data_i18n), existing);
    });
  }
  if ([...incoming].some((code) => !existing.has(code))) {
    throw deny('Only administrators can add or change Custom HTML widgets, because their code runs in visitors’ browsers.');
  }
}

async function prepareCommentRows(db: DBAdapter, rows: DbRow[], caller: Caller): Promise<void> {
  const enabled = await db.getOption<unknown>('comments_enabled', true).catch(() => true);
  if (enabled === false || ['false', '0'].includes(String(enabled))) throw deny('Comments are switched off on this site.');
  const moderation = await db.getOption<unknown>('comment_moderation', true).catch(() => true);
  const held = !(moderation === false || ['false', '0'].includes(String(moderation)));
  const profile = await db.selectOne('profiles', { where: { id: caller.id! }, columns: 'display_name' }).catch(() => null);
  const name = String(profile?.display_name || '').trim().slice(0, 80) || 'Member';

  for (const row of rows) {
    const content = String(row.content ?? '').trim();
    if (!content) throw new RuleDenied(400, 'Write a comment first.');
    if (content.length > COMMENT_MAX_LENGTH) throw new RuleDenied(400, `A comment can be at most ${COMMENT_MAX_LENGTH} characters.`);
    const page = await db.selectOne('pages', { where: { id: row.page_id as DbValue }, columns: 'id,status,comments_open' });
    if (!page || page.status !== 'published' || page.comments_open === false || page.comments_open === 0) {
      throw deny('Comments are closed on this page.');
    }
    if (row.parent_id !== undefined && row.parent_id !== null) {
      const parent = await db.selectOne('comments', { where: { id: row.parent_id as DbValue }, columns: 'id,page_id' });
      if (!parent || String(parent.page_id) !== String(row.page_id)) throw new RuleDenied(400, 'That reply belongs to another page.');
    }
    row.content = content;
    row.author_id = caller.id;
    row.author_name = name;
    row.author_email = null;
    row.status = held ? 'pending' : 'approved';
    delete row.created_at;
  }
}

/**
 * Checks and rewrites one write so it touches only rows the caller may change. Throws `RuleDenied`.
 * Runs after `authorizeRequest`, so the caller is signed in and holds the table's capability.
 */
export async function prepareWrite(db: DBAdapter, action: string, table: string, body: Record<string, unknown>, caller: Caller): Promise<void> {
  if (!OWNED_TABLES.has(table)) return;
  const id = safeId(caller);
  if (!id) throw new RuleDenied(401, 'Sign in to change this site’s data.');
  const rows = asRows(action === 'update' ? body.patch : body.rows);

  switch (table) {
    case 'pages':
    case 'posts': {
      const others = can(caller, 'edit_others_posts');
      const publishes = rows.some((row) => row.status === 'published');
      if (publishes && !can(caller, 'publish_posts')) throw deny('Your role can save drafts but not publish. Ask an editor to publish it.');
      if (action === 'upsert' && !others) throw deny('Saving many pages at once needs the edit_others_posts capability.');
      if (action !== 'delete') await guardHtmlWidgets(db, table, action, body, rows, caller);
      if (action === 'insert') rows.forEach((row) => { if (!others || !row.author_id) row.author_id = id; });
      if (action === 'update') {
        if (!others) {
          rows.forEach((row) => { delete row.author_id; });
          scopeTo(body, 'author_id', id);
        }
        // As on Supabase: without publish_posts, a page that is already live is not yours to change.
        if (!can(caller, 'publish_posts')) {
          const filter = filterOf(body);
          body.filter = { ...filter, notEq: { ...(filter.notEq ?? {}), status: 'published' } };
          delete body.where;
        }
      }
      if (action === 'delete') {
        if (!can(caller, 'delete_posts')) throw deny('Your role cannot delete content.');
        if (!can(caller, 'delete_others_posts')) scopeTo(body, 'author_id', id);
      }
      return;
    }
    case 'media': {
      const others = can(caller, 'edit_others_posts');
      if (action === 'upsert' && !others) throw deny('Saving many media items at once needs the edit_others_posts capability.');
      if (action === 'insert') rows.forEach((row) => { row.uploaded_by = id; });
      if ((action === 'update' || action === 'delete') && !others) {
        rows.forEach((row) => { delete row.uploaded_by; });
        scopeTo(body, 'uploaded_by', id);
      }
      return;
    }
    case 'comments': {
      const moderator = can(caller, 'moderate_comments');
      if (action === 'insert') {
        if (moderator) rows.forEach((row) => { if (!row.author_id) row.author_id = id; });
        else await prepareCommentRows(db, rows, caller);
        return;
      }
      if (action === 'delete') {
        if (!moderator) scopeTo(body, 'author_id', id);
        return;
      }
      if (!moderator) throw deny('Only moderators can change comments.');
      return;
    }
    case 'profiles':
    case 'profile_details': {
      if (can(caller, 'edit_users')) return;
      if (action === 'delete' && table === 'profiles') throw deny('Only roles that can edit users delete accounts.');
      if (action === 'insert' || action === 'upsert') {
        rows.forEach((row) => { row.id = id; });
        const conflict = (body.conflictColumns as string[] | undefined) ?? ['id'];
        if (action === 'upsert' && (conflict.length !== 1 || conflict[0] !== 'id')) throw deny('Your profile can only be saved by its id.');
        return;
      }
      rows.forEach((row) => { delete row.id; });
      scopeTo(body, 'id', id);
      return;
    }
    case 'bookmarks': {
      if (action === 'insert' || action === 'upsert') {
        rows.forEach((row) => { row.user_id = id; });
        const conflict = (body.conflictColumns as string[] | undefined) ?? [];
        if (action === 'upsert' && !conflict.includes('user_id')) throw deny('Saved items can only be updated by owner, target and collection.');
        return;
      }
      rows.forEach((row) => { delete row.user_id; });
      scopeTo(body, 'user_id', id);
      return;
    }
    default:
  }
}

/** True for a table nothing in this module or index.ts names: only a settings manager touches it. */
export const isUnlistedTable = (table: string): boolean =>
  !PUBLIC_TABLES.has(table) && !OWNED_TABLES.has(table) && !MANAGED_TABLES.has(table);
