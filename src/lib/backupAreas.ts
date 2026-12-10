/**
 * Which part of the site each table and setting belongs to, for Settings → Backup → "Back up one area".
 *
 * `rwp_backup_export()` returns every table; an area is a filter over that result, written in the
 * `react-wp-plugin-backup` format so the existing `rwp_restore_plugin_data()` puts it back: it replaces
 * only the tables in the file and writes only its option rows. No database change is needed.
 *
 * A table that no area claims lands in "Other" instead of being left out, so a plugin added later is still
 * covered by the all-areas backup. `tests/backupAreas.test.mjs` fails when a table declared by a plugin's
 * manifest or schema.sql has no area of its own.
 */

export interface BackupArea {
  id: string;
  label: string;
  description: string;
  /** Table names (exact) or prefixes (ending in `*`). */
  tables: string[];
  /** Option names (exact) or prefixes (ending in `*`). A leading `!` is not used: see `coreOptions`. */
  options: string[];
  /** The plugin whose data this is: shown when it is not active on the site. */
  plugin?: string;
  /** True for the area that takes the options no other area owns. */
  coreOptions?: boolean;
  /** True when the media library's files can be added to the file. */
  media?: boolean;
}

export const backupAreas: BackupArea[] = [
  {
    id: 'settings',
    label: 'Settings & plugin list',
    description: 'Site settings (Settings screens, theme, widgets), the list of installed plugins and which are active, roles and capabilities, and translations.',
    tables: ['theme_settings', 'plugins', 'rwp_role_capabilities', 'rwp_user_capabilities', 'rwp_translations', 'rwp_quota_overrides'],
    options: [],
    coreOptions: true,
  },
  {
    id: 'content',
    label: 'Pages, posts & comments',
    description: 'Pages and posts (with their page builder layouts), categories, tags, menus, comments, custom fields, profile details, likes, follows and bookmarks.',
    tables: ['pages', 'posts', 'categories', 'comments', 'menus', 'rwp_meta', 'rwp_terms', 'rwp_term_relationships',
      'profile_details', 'likes', 'follows', 'taxonomy_follows', 'bookmarks', 'page_views'],
    options: [],
  },
  {
    id: 'media',
    label: 'Media library',
    description: 'The library list and folders. Tick "Include media files" to put the files themselves in the backup.',
    tables: ['media', 'media_folders'],
    options: [],
    media: true,
  },
  {
    id: 'rwp-shop',
    label: 'Shop (rwp-shop)',
    description: 'Products, variations, categories, orders, customers, coupons, reviews, tax and shipping, and the shop settings.',
    tables: ['shop_*'],
    options: ['shop_*'],
    plugin: 'rwp-shop',
  },
  {
    id: 'rwp-page-builder',
    label: 'Page builder (rwp-page-builder)',
    description: 'Saved templates, form entries, form settings, layout revisions and the global styles. Each page\'s own layout is stored with the page, in "Pages, posts & comments".',
    tables: ['elementor_templates', 'form_submissions', 'page_builder_revisions', 'builder_form_settings'],
    options: ['builder_*'],
    plugin: 'rwp-page-builder',
  },
  {
    id: 'rwp-chat',
    label: 'Chat (rwp-chat)',
    description: 'Conversations, canned replies, the knowledge base and its gaps, and the chat settings. The bot token is never included.',
    tables: ['chat_*', 'live_agent_requests'],
    options: ['chat_*'],
    plugin: 'rwp-chat',
  },
  {
    id: 'rwp-developers',
    label: 'Developers (rwp-developers)',
    description: 'Your plugins, versions, selling rules, orders, licences, refunds and listings, and the developer settings.',
    tables: ['dev_*'],
    options: ['dev_*'],
    plugin: 'rwp-developers',
  },
  {
    id: 'rwp-plugin-marketplace',
    label: 'Plugin marketplace',
    description: 'The marketplace catalogue, licences, purchases, invoices, refunds, tickets and marketplace settings.',
    tables: ['rwp_plugin*', 'rwp_marketplace*', 'rwp_license*', 'rwp_site_*', 'rwp_refund*', 'rwp_external_*',
      'rwp_seller_*', 'rwp_ticket_*', 'rwp_store_*'],
    options: ['rwp_marketplace_*'],
    plugin: 'rwp-plugin-marketplace',
  },
  {
    id: 'rwp-saas-installer',
    label: 'SaaS installer',
    description: 'Installations, workers, jobs and provisioning records.',
    tables: ['saas_installer_*', 'rwp_installer_*', 'rwp_provision_*'],
    options: ['saas_installer_*'],
    plugin: 'rwp-saas-installer',
  },
  {
    id: 'rwp-code-snippets',
    label: 'Code snippets',
    description: 'Every saved code snippet.',
    tables: ['code_snippets'],
    options: [],
    plugin: 'rwp-code-snippets',
  },
  {
    id: 'rwp-payments-plus',
    label: 'Payments Plus',
    description: 'The settings of the extra payment gateways. Secret keys are server environment variables and are never in a backup.',
    tables: [],
    options: ['rwp_payments_plus_*'],
    plugin: 'rwp-payments-plus',
  },
  {
    id: 'rwp-static-pages',
    label: 'Static pages',
    description: 'The saved snapshots of the pages chosen to open instantly, and which blocks load live.',
    tables: ['rwp_static_pages'],
    options: [],
    plugin: 'rwp-static-pages',
  },
  {
    id: 'other',
    label: 'Other plugin data',
    description: 'Tables from any other plugin, and anything not listed above.',
    tables: [],
    options: [],
  },
];

const matches = (patterns: string[], name: string) =>
  patterns.some((pattern) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern));

/** Tables the area-based files never carry as tables: `options` goes in the `options` list, `profiles` is rebuilt from users. */
const NEVER_TABLES = new Set(['options', 'profiles', 'system_settings']);

export const areaOfTable = (table: string): BackupArea => (
  backupAreas.find((area) => matches(area.tables, table)) || backupAreas.find((area) => area.id === 'other')!
);

export const areaOfOption = (name: string): BackupArea => (
  backupAreas.find((area) => !area.coreOptions && matches(area.options, name))
  || backupAreas.find((area) => area.coreOptions)!
);

export interface AreaBackup {
  format: 'react-wp-plugin-backup';
  version: 1;
  created_at: string;
  plugin: { id: string; name: string };
  area: string;
  tables: Record<string, Array<Record<string, unknown>>>;
  options: Array<{ option_name: string; option_value: string }>;
  site?: { title?: string; origin?: string };
}

export interface FullExport {
  created_at?: string;
  tables: Record<string, Array<Record<string, unknown>>>;
}

/** The part of a full export that belongs to one area. */
export function sliceArea(full: FullExport, area: BackupArea, site?: AreaBackup['site']): AreaBackup {
  const tables: AreaBackup['tables'] = {};
  for (const [name, rows] of Object.entries(full.tables || {})) {
    if (NEVER_TABLES.has(name)) continue;
    if (areaOfTable(name).id === area.id) tables[name] = rows;
  }
  const options = ((full.tables?.options || []) as Array<{ option_name: string; option_value: string }>)
    .filter((row) => areaOfOption(String(row.option_name)).id === area.id)
    .map((row) => ({ option_name: row.option_name, option_value: row.option_value }));
  return {
    format: 'react-wp-plugin-backup',
    version: 1,
    created_at: new Date().toISOString(),
    plugin: { id: area.id, name: area.label },
    area: area.id,
    tables,
    options,
    site,
  };
}

/** Rows and settings an area holds, for the screen. */
export const areaSize = (backup: AreaBackup) => ({
  rows: Object.values(backup.tables).reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0),
  settings: backup.options.length,
  tables: Object.keys(backup.tables).length,
});
