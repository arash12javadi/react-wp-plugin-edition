import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describeDbError, client } from './db';
import { loadSettings } from './settings';
import { fetchMediaStorageConfig, uploadCredentialsFrom, uploadToCloudinary, uploadToImageKit } from './uploads';
import { siteMediaFolder } from './mediaScope';
import type { MediaItem } from './types';
import { areaSize, backupAreas, sliceArea, type AreaBackup, type BackupArea } from './backupAreas';

/**
 * A backup is a ZIP holding backup.json (every table, from rwp_backup_export) and, optionally,
 * the media library's files under media/. The database half is exported and restored by SQL
 * functions so the restore is one transaction; this file only packs, unpacks and moves media.
 */

export interface BackupUser {
  id: string;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  role: string;
}

export interface BackupData {
  /** A whole site, or the data of one plugin (downloaded by Plugins → Uninstall → Delete data). */
  format: 'react-wp-backup' | 'react-wp-plugin-backup';
  plugin?: { id?: string; name?: string; version?: string };
  options?: Array<{ option_name: string; option_value: string }>;
  version: number;
  created_at: string;
  site?: { title?: string; origin?: string };
  tables: Record<string, Array<Record<string, unknown>>>;
  users: BackupUser[];
  /** Present when media files were included. path is the file's name inside the ZIP. */
  media_files?: Array<{ media_id: string; path: string }>;
}

export interface LoadedBackup {
  fileName: string;
  data: BackupData;
  files: Record<string, Uint8Array>;
}

export interface RestoreReport {
  counts: Record<string, number>;
  warnings: string[];
  users_matched: number;
  users_unmatched: number;
  mediaUploaded: number;
}

type Progress = (message: string) => void;

const MIGRATION = 'supabase/schema.sql';

// Keys that describe where this site uploads to, rather than what it contains.
const MEDIA_SETTING_KEYS = ['cloudinary_cloud_name', 'cloudinary_upload_preset', 'imagekit_public_key', 'imagekit_url_endpoint'] as const;

const explainRpcError = (error: unknown, action: 'export' | 'restore'): string => {
  const { code, message = '' } = (error || {}) as { code?: string; message?: string };
  // The universal engine (PostgreSQL, MySQL, SQLite, Turso) has no database functions to call.
  if (/Supabase-specific database function/i.test(message)) {
    return 'Settings → Backup needs a Supabase database. This site uses another database: back it up with the tools of that database '
      + '(pg_dump for PostgreSQL, mysqldump for MySQL, a copy of the .db file for SQLite, turso db shell for Turso), together with the media folder.';
  }
  if (code === 'PGRST202' || /could not find the function/i.test(message)) {
    return `The backup functions are not in the database yet. Run ${MIGRATION} in the Supabase SQL Editor, then try again.`;
  }
  if (code === '57014') {
    return `The database cancelled the ${action} because it ran longer than the time limit for signed-in users (8 seconds by default on Supabase). Nothing was changed. `
      + `In the Supabase SQL Editor run: alter role authenticated set statement_timeout = '60s'; notify pgrst, 'reload config'; — then try again.`;
  }
  return describeDbError(error);
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : describeDbError(error));

const safeFileName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(-120) || 'file';

const urlFileName = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  } catch {
    return '';
  }
};

/** Runs tasks with a small concurrency limit, so a large library doesn't open hundreds of downloads at once. */
async function eachLimited<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(item);
    }
  });
  await Promise.all(workers);
}

export const formatBackupDate = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

/**
 * Saving a `Blob` is part of reading and writing backups, so callers here expect both helpers from
 * this module — plugins such as the shop's Backup screen import `{ downloadBlob, formatBackupDate }`
 * from `src/lib/backup`.
 *
 * The implementation still lives in `./download`: that module is what the Setup Wizard imports for
 * the `.env` it hands back, and pulling it in from here would drag fflate, the database client and
 * every media uploader into that screen. Re-exporting keeps that split intact while restoring the
 * surface those callers rely on.
 */
export { downloadBlob } from './download';

const optionValue = (data: BackupData, name: string) =>
  String(data.tables.options?.find((row) => row.option_name === name)?.option_value ?? '');

export async function createBackup(includeMedia: boolean, onProgress: Progress) {
  onProgress('Reading the database…');
  const { data, error } = await client.rpc('rwp_backup_export');
  if (error) throw new Error(explainRpcError(error, 'export'));
  const backup = data as BackupData;
  backup.site = { title: optionValue(backup, 'site_title'), origin: window.location.origin };

  const zip: Zippable = {};
  const failed: string[] = [];
  if (includeMedia) {
    const hosted = ((backup.tables.media || []) as unknown as MediaItem[]).filter((item) => item.provider !== 'external');
    backup.media_files = [];
    let done = 0;
    await eachLimited(hosted, 4, async (item) => {
      const label = item.file_name || urlFileName(item.url) || item.url;
      try {
        const response = await fetch(item.url);
        if (!response.ok) throw new Error(`the server answered HTTP ${response.status}`);
        const path = `media/${item.id}-${safeFileName(urlFileName(item.url) || item.file_name || 'file')}`;
        // Images and video are already compressed; storing them avoids burning CPU for nothing.
        zip[path] = [new Uint8Array(await response.arrayBuffer()), { level: 0 }];
        backup.media_files!.push({ media_id: item.id, path });
      } catch (downloadError) {
        const reason = downloadError instanceof TypeError
          ? 'the browser could not download it (offline, or the host does not allow cross-origin downloads)'
          : errorText(downloadError);
        failed.push(`${label}: ${reason}`);
      } finally {
        done += 1;
        onProgress(`Downloading media ${done} of ${hosted.length}…`);
      }
    });
  }

  onProgress('Compressing…');
  zip['backup.json'] = [strToU8(JSON.stringify(backup)), { level: 6 }];
  const bytes = zipSync(zip);
  const slug = (backup.site.title || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  return {
    blob: new Blob([bytes], { type: 'application/zip' }),
    fileName: `react-wp-backup-${slug}-${stamp}.zip`,
    mediaIncluded: backup.media_files?.length ?? 0,
    failed,
  };
}

export async function readBackupFile(file: File): Promise<LoadedBackup> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let files: Record<string, Uint8Array> = {};
  let text: string;

  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      files = unzipSync(bytes);
    } catch (zipError) {
      throw new Error(`"${file.name}" is a ZIP file but could not be opened (${errorText(zipError)}). It may be incomplete — try downloading it again.`);
    }
    if (!files['backup.json']) {
      throw new Error(`"${file.name}" is a ZIP file without a backup.json inside, so it was not made by React-WP's Backup screen.`);
    }
    text = strFromU8(files['backup.json']);
  } else {
    text = strFromU8(bytes);
  }

  let data: BackupData;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`"${file.name}" is neither a ZIP nor a JSON file. Choose the .zip file downloaded from Settings → Backup.`);
  }
  if (data?.format !== 'react-wp-backup' && data?.format !== 'react-wp-plugin-backup') {
    throw new Error(`"${file.name}" is not a React-WP backup: its "format" field is ${data?.format ? `"${data.format}"` : 'missing'}.`);
  }
  if (!Array.isArray(data.users)) data.users = [];
  if (data.version !== 1) {
    throw new Error(`This backup uses format version ${data.version}, but this site only understands version 1. Update this site to the version that made the backup.`);
  }
  if (!data.tables || typeof data.tables !== 'object') {
    throw new Error(`"${file.name}" has no tables, so there is nothing to restore.`);
  }
  return { fileName: file.name, data, files };
}

/** Providers the backup's included files would be uploaded to, and whether this site is set up for each. */
export async function mediaUploadReadiness(loaded: LoadedBackup) {
  const media = new Map((loaded.data.tables.media || []).map((row) => [String(row.id), row]));
  const providers = new Set(
    (loaded.data.media_files || [])
      .map((entry) => String(media.get(entry.media_id)?.provider || ''))
      .filter(Boolean),
  );
  const settings = await loadSettings();
  // The provider and its credentials are saved on the Media & storage card under Settings →
  // Integrations; `uploadCredentialsFrom` merges that row over the legacy per-option fields.
  const credentials = uploadCredentialsFrom(settings, await fetchMediaStorageConfig());
  const missing: string[] = [];
  if (providers.has('cloudinary') && (!credentials.cloudinary.cloudName || !credentials.cloudinary.uploadPreset)) {
    missing.push('Cloudinary (cloud name and unsigned upload preset)');
  }
  if (providers.has('imagekit') && !credentials.imagekit.publicKey) missing.push('ImageKit (public key)');
  return { providers: [...providers], missing };
}

/** True for the data file of one plugin, which replaces only that plugin's tables and settings. */
export const isPluginDataBackup = (data: BackupData) => data.format === 'react-wp-plugin-backup';

export async function restoreBackup(loaded: LoadedBackup, reuploadMedia: boolean, onProgress: Progress): Promise<RestoreReport> {
  if (isPluginDataBackup(loaded.data)) {
    onProgress(`Restoring the data of ${loaded.data.plugin?.name || 'the plugin'}…`);
    const { data: result, error } = await client.rpc('rwp_restore_plugin_data', { p_backup: loaded.data });
    if (error) throw new Error(explainRpcError(error, 'restore'));
    const report = result as { counts: Record<string, number>; warnings: string[] };
    return { counts: report.counts || {}, warnings: report.warnings || [], users_matched: 0, users_unmatched: 0, mediaUploaded: 0 };
  }
  // Work on a copy: a failed upload must leave the loaded backup intact for another attempt.
  const data = structuredClone(loaded.data);
  let uploaded = 0;

  if (reuploadMedia && data.media_files?.length) {
    const settings = await loadSettings();
    // The provider credentials are saved under Settings → Integrations now; the per-option upload
    // settings are still merged in so a backup taken from an older site restores without edits.
    const credentials = uploadCredentialsFrom(settings, await fetchMediaStorageConfig());
    const rows = new Map((data.tables.media || []).map((row) => [String(row.id), row]));
    const replacements: Array<[string, string]> = [];

    for (const [index, entry] of data.media_files.entries()) {
      const row = rows.get(entry.media_id);
      const bytes = loaded.files[entry.path];
      // Only Cloudinary and ImageKit files can be uploaded from the browser. A file kept on the server's disk or in S3
      // keeps its address, as an external link does.
      if (!row || !bytes || (row.provider !== 'cloudinary' && row.provider !== 'imagekit')) continue;
      const provider = row.provider === 'imagekit' ? 'ImageKit' : 'Cloudinary';
      const name = entry.path.split('/').pop()!.slice(entry.media_id.length + 1);
      onProgress(`Uploading media ${index + 1} of ${data.media_files.length} to ${provider}…`);
      let result;
      try {
        // `BlobPart` accepts only a view onto a plain ArrayBuffer, and the unzipped bytes are typed
        // as the wider ArrayBufferLike; a copy satisfies it (a File copies its parts regardless).
        const file = new File([new Uint8Array(bytes)], name);
        // Restored files go back under media/<library folder>, the same namespace a normal
        // upload uses, so a later site reset or plugin uninstall can still account for them.
        const providerFolder = siteMediaFolder(row.folder);
        result = row.provider === 'imagekit'
          ? await uploadToImageKit(file, credentials, () => {}, providerFolder)
          : await uploadToCloudinary(file, credentials, () => {}, providerFolder);
      } catch (uploadError) {
        const leftover = uploaded ? ` The ${uploaded} file(s) uploaded before it stay in your media account, unused.` : '';
        throw new Error(`Uploading "${name}" to ${provider} failed, so nothing was restored: ${errorText(uploadError)}.${leftover}`);
      }
      uploaded += 1;
      replacements.push([String(row.url), result.url]);
      Object.assign(row, {
        url: result.url,
        provider: result.provider,
        provider_file_id: result.provider_file_id,
        width: result.width ?? row.width,
        height: result.height ?? row.height,
        bytes: result.bytes ?? row.bytes,
      });
    }

    // The old URLs are also inside page HTML, builder layouts, products, avatars and options.
    // Longest first, so a URL that is a prefix of another cannot corrupt it.
    replacements.sort((a, b) => b[0].length - a[0].length);
    let text = JSON.stringify({ tables: data.tables, users: data.users });
    for (const [from, to] of replacements) text = text.split(from).join(to);
    const rewritten = JSON.parse(text) as Pick<BackupData, 'tables' | 'users'>;
    data.tables = rewritten.tables;
    data.users = rewritten.users;

    // New uploads should keep going to this site's account, not the one the files came from.
    const options = data.tables.options || [];
    data.tables.options = options.filter((row) => !MEDIA_SETTING_KEYS.includes(row.option_name as typeof MEDIA_SETTING_KEYS[number]));
    for (const key of MEDIA_SETTING_KEYS) {
      if (settings[key]) data.tables.options.push({ option_name: key, option_value: settings[key] });
    }
  }

  // The files travel in the ZIP; the database only needs the manifest-free JSON.
  delete data.media_files;
  onProgress('Restoring the database…');
  const { data: result, error } = await client.rpc('rwp_backup_import', { p_backup: data });
  if (error) {
    const leftover = uploaded ? ` The ${uploaded} media file(s) uploaded for this restore stay in your media account, unused.` : '';
    throw new Error(`${explainRpcError(error, 'restore')}${leftover}`);
  }
  return { ...(result as Omit<RestoreReport, 'mediaUploaded'>), mediaUploaded: uploaded };
}

export const summarizeBackup = (data: BackupData) => {
  const counts = Object.entries(data.tables)
    .map(([table, rows]) => [table, Array.isArray(rows) ? rows.length : 0] as const)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  const count = (table: string) => data.tables[table]?.length ?? 0;
  return {
    title: isPluginDataBackup(data) ? `${data.plugin?.name || data.plugin?.id || 'Plugin'} data` : data.site?.title || optionValue(data, 'site_title') || 'Untitled site',
    origin: data.site?.origin || '',
    createdAt: data.created_at,
    counts,
    totalRows: counts.reduce((sum, [, rows]) => sum + rows, 0),
    pages: (data.tables.pages || []).filter((row) => !row.is_post).length,
    posts: (data.tables.pages || []).filter((row) => row.is_post).length,
    products: count('shop_products'),
    orders: count('shop_orders'),
    media: count('media'),
    users: data.users?.length ?? 0,
    mediaFiles: data.media_files?.length ?? 0,
  };
};

// ---------------------------------------------------------------------------------------------------
// Back up one area, or every area as separate files (Settings → Backup → Back up one area)

const stampNow = () => new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');

const slugOf = (title: string) => (title || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';

async function exportEverything(onProgress: Progress) {
  onProgress('Reading the database…');
  const { data, error } = await client.rpc('rwp_backup_export');
  if (error) throw new Error(explainRpcError(error, 'export'));
  const full = data as BackupData;
  full.site = { title: optionValue(full, 'site_title'), origin: window.location.origin };
  return full;
}

/** Downloads the library files of a backup into a ZIP, as createBackup does. Failed downloads are reported. */
async function addMediaFiles(zip: Zippable, mediaRows: MediaItem[], onProgress: Progress) {
  const hosted = mediaRows.filter((item) => item.provider !== 'external');
  const files: Array<{ media_id: string; path: string }> = [];
  const failed: string[] = [];
  let done = 0;
  await eachLimited(hosted, 4, async (item) => {
    const label = item.file_name || urlFileName(item.url) || item.url;
    try {
      const response = await fetch(item.url);
      if (!response.ok) throw new Error(`the server answered HTTP ${response.status}`);
      const path = `media/${item.id}-${safeFileName(urlFileName(item.url) || item.file_name || 'file')}`;
      zip[path] = [new Uint8Array(await response.arrayBuffer()), { level: 0 }];
      files.push({ media_id: item.id, path });
    } catch (downloadError) {
      failed.push(`${label}: ${downloadError instanceof TypeError ? 'the browser could not download it' : errorText(downloadError)}`);
    } finally {
      done += 1;
      onProgress(`Downloading media ${done} of ${hosted.length}…`);
    }
  });
  return { files, failed };
}

export interface AreaExportResult {
  blob: Blob;
  fileName: string;
  size: { rows: number; settings: number; tables: number };
  mediaIncluded: number;
  failed: string[];
}

/** One area as a file: a small .json, or a .zip when the media files come with it. */
export async function createAreaBackup(area: BackupArea, includeMedia: boolean, onProgress: Progress): Promise<AreaExportResult> {
  const full = await exportEverything(onProgress);
  const backup = sliceArea(full, area, full.site);
  const slug = slugOf(full.site?.title || '');
  const base = `react-wp-${area.id}-${slug}-${stampNow()}`;
  const size = areaSize(backup);
  if (!(area.media && includeMedia)) {
    return { blob: new Blob([JSON.stringify(backup)], { type: 'application/json' }), fileName: `${base}.json`, size, mediaIncluded: 0, failed: [] };
  }
  const zip: Zippable = {};
  const { files, failed } = await addMediaFiles(zip, (backup.tables.media || []) as unknown as MediaItem[], onProgress);
  zip['media-files.json'] = [strToU8(JSON.stringify(files)), { level: 6 }];
  zip['backup.json'] = [strToU8(JSON.stringify(backup)), { level: 6 }];
  return { blob: new Blob([zipSync(zip)], { type: 'application/zip' }), fileName: `${base}.zip`, size, mediaIncluded: files.length, failed };
}

/** Every area as its own .json inside one ZIP (areas/<id>.json), so one area can be restored without the rest. */
export async function createAllAreasBackup(includeMedia: boolean, onProgress: Progress): Promise<AreaExportResult> {
  const full = await exportEverything(onProgress);
  const zip: Zippable = {};
  const total = { rows: 0, settings: 0, tables: 0 };
  const index: Array<{ area: string; label: string; file: string; rows: number; settings: number }> = [];
  for (const area of backupAreas) {
    const backup = sliceArea(full, area, full.site);
    const size = areaSize(backup);
    if (!size.rows && !size.settings) continue;
    zip[`areas/${area.id}.json`] = [strToU8(JSON.stringify(backup)), { level: 6 }];
    index.push({ area: area.id, label: area.label, file: `areas/${area.id}.json`, rows: size.rows, settings: size.settings });
    total.rows += size.rows;
    total.settings += size.settings;
    total.tables += size.tables;
  }
  let mediaIncluded = 0;
  let failed: string[] = [];
  if (includeMedia) {
    const result = await addMediaFiles(zip, (full.tables.media || []) as unknown as MediaItem[], onProgress);
    zip['media-files.json'] = [strToU8(JSON.stringify(result.files)), { level: 6 }];
    mediaIncluded = result.files.length;
    failed = result.failed;
  }
  zip['index.json'] = [strToU8(JSON.stringify({
    format: 'react-wp-area-backups', version: 1, created_at: new Date().toISOString(), site: full.site, areas: index,
    note: 'Unzip, then Settings → Backup → Import accepts any one areas/<name>.json file. For the whole site in one step use the full backup.',
  }, null, 2)), { level: 6 }];
  const fileName = `react-wp-all-areas-${slugOf(full.site?.title || '')}-${stampNow()}.zip`;
  return { blob: new Blob([zipSync(zip)], { type: 'application/zip' }), fileName, size: total, mediaIncluded, failed };
}

export type { AreaBackup };
