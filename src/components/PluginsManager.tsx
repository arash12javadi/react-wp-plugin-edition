import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock, CircleArrowUp, Gift, Info, KeyRound, LoaderCircle, Lock, Power, PowerOff, Puzzle,
  RefreshCw, RotateCw, ShieldCheck, ShoppingCart, Trash2, TriangleAlert, Upload,
} from 'lucide-react';
import { describeDbError, client, getOption, updateOption } from '../lib/db';
import { rwp, type RwpInstalledPlugin } from '../lib/rwp';
import {
  PLUGIN_LICENSES_OPTION,
  PLUGIN_LICENSE_SHOP_URL,
  defaultActivePluginIds,
  fetchPluginLicenseReport,
  isCommercialPlugin,
  pluginActivationLocked,
  pluginLicenseAddonFor,
  isLegacyPluginLicenseKey,
  pluginLicenseKeyFrom,
  pluginLicenseParts,
  readPluginLicenses,
} from '../lib/pluginLicense';
import { BulkBar, RowCheckbox, SelectAllCheckbox, useBulkSelection } from './BulkActions';
import PluginUploadModal, { readPendingInstallResult } from './PluginUploadModal';
import PluginUpdatesPanel, { usePluginUpdates } from './PluginUpdatesPanel';
import PluginUpdateDialog from './PluginUpdateDialog';
import LicenseLinkPanel from './LicenseLinkPanel';
import { callLink } from '../lib/licenseLinkApi';
import PluginUninstallModal from './PluginUninstallModal';
import PluginDetailsModal from './PluginDetailsModal';
import { installPluginSchema } from '../lib/pluginSchema';
import { committedPluginVersions, latestPluginVersions } from '../lib/gitDeployment';
import { compareVersions } from '../lib/updates';
import { waitForDatabaseApi } from '../lib/boot';
import styles from './PluginsManager.module.css';

const activationOption = 'rwp_active_plugins';

/**
 * Where the sold plugins and their keys are offered, named once in `src/lib/pluginLicense.js` because
 * the server says the same address in the 402 a locked plugin answers and in its "no key stored"
 * verdict. It is the plugins page rather than the shop: a customer who followed a link out of a locked
 * plugin row wants to see what the plugin does before they buy.
 */
const SHOP_URL = PLUGIN_LICENSE_SHOP_URL;

/**
 * What `GET /api/plugins/<id>/license` answers.
 *
 * `required: false` is the common case - a plugin that is not one of the four sold ones - and it is
 * the server that decides, not this screen: the commercial set is `COMMERCIAL_PLUGIN_ADDONS`
 * (`src/lib/pluginLicense.js`), and the key it is checked against is verified there against the vendor's public key; a
 * browser never needs the private half.
 */
interface PluginLicenseReport {
  success: boolean;
  /** False for a free plugin, and for one that ships no server module (nothing to gate). */
  required: boolean;
  licensed: boolean;
  status: 'free' | 'licensed' | 'grace' | 'missing' | 'invalid' | 'wrong-plugin' | 'revoked' | 'expired' | 'unknown';
  addon: string;
  pluginId: string;
  /** The stored key, masked by the server. Never the whole key. */
  key?: string;
  expiresOn?: string;
  daysLeft?: number;
  /** True while the keys come from the last good read because the key store cannot be read right now. */
  degraded?: boolean;
  offlineUntil?: string;
  /** Set while an expired key is still inside its grace period. */
  graceDaysLeft?: number;
  graceEndsOn?: string;
  message: string;
}

interface PluginRow extends RwpInstalledPlugin {
  plugin_id: string;
  /** Set when the folder on disk is at another version than the running build: the build still shows `version` until it is rebuilt. */
  built_version?: string;
  folder: string | null;
  source: string;
  installed_at: string;
  updated_at: string;
}

/** What server.mjs found in plugins/ on disk. */
interface PluginFiles {
  /** False when the listing could not be fetched; `reason` says why. Delete is disabled then. */
  available: boolean;
  reason?: string;
  onDisk: string[];
  /** Folders on disk that the running build does not contain yet. */
  notBuilt: Array<{ id: string; folder: string; name: string }>;
  problems: string[];
}

const fetchPluginFiles = async (accessToken: string | undefined): Promise<Omit<PluginFiles, 'notBuilt'> & { plugins: Array<{ id: string; folder: string; name: string; version?: string }> }> => {
  const unavailable = (reason: string) => ({ available: false, reason, onDisk: [], plugins: [], problems: [] });
  if (!accessToken) return unavailable('You are not signed in.');
  let response: Response;
  try {
    response = await fetch('/api/plugin-files', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
  } catch {
    return unavailable('The Node server (server.mjs) could not be reached.');
  }
  const body = await response.json().catch(() => ({})) as { plugins?: Array<{ id: string; folder: string; name: string; version?: string }>; problems?: string[]; error?: string };
  if (!response.ok) {
    return unavailable(response.status === 404
      ? 'This host has no /api/plugin-files endpoint. Plugin files can only be managed when the site runs on server.mjs (npm start); on Vercel, remove the folder from the repository and redeploy.'
      : body.error || `GET /api/plugin-files returned HTTP ${response.status}${response.status >= 500 ? '. In development, is server.mjs running on :3000?' : '.'}`);
  }
  const plugins = body.plugins || [];
  return { available: true, onDisk: plugins.map((plugin) => plugin.id), plugins, problems: body.problems || [] };
};

const readActiveIds = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

const readOptionIds = (value: string | null | undefined): string[] => {
  if (!value) return [];
  try {
    return readActiveIds(JSON.parse(value));
  } catch {
    return [];
  }
};

/**
 * The host's verdict on one plugin's license, typed for this screen.
 *
 * `null` means "no report", which is **not** a licence: for one of the four sold plugins the row then
 * shows **Locked** and **Inactive**, because `pluginActivationLocked` treats anything but a literal
 * `true` as unverified. A free plugin is free because `isCommercialPlugin` says so, never because a
 * request failed. The fetching is `fetchPluginLicenseReport` in `src/lib/pluginLicense.js`, so `App.tsx`
 * asks the same question in the same way.
 */
const fetchPluginLicense = async (pluginId: string): Promise<PluginLicenseReport | null> =>
  await fetchPluginLicenseReport(pluginId) as PluginLicenseReport | null;

/**
 * The keys in one line for a locked plugin: what is stored (masked) and what to do about it.
 *
 * Masked, always: the server never sends a whole key back, and this string is rendered, so a screenshot
 * of the Plugins screen cannot carry a key that would unlock another site.
 */
const licenseDetail = (report: PluginLicenseReport): string => {
  if (!report.required) return report.message;
  if (report.status === 'licensed' || report.status === 'grace') {
    return [report.message, report.key ? `Stored key ${report.key} - clear the field and save to remove it.` : '']
      .filter(Boolean)
      .join(' ');
  }
  return report.key ? `${report.message} (stored: ${report.key})` : report.message;
};

export default function PluginsManager() {
  const [plugins, setPlugins] = useState<PluginRow[]>([]);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [, refresh] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [files, setFiles] = useState<PluginFiles>({ available: false, onDisk: [], notBuilt: [], problems: [] });
  /** The plugin whose uninstall dialog is open, or null. */
  const [uninstalling, setUninstalling] = useState<PluginRow | null>(null);
  /** The plugin whose Details dialog is open, or null. */
  const [details, setDetails] = useState<PluginRow | null>(null);
  const [pendingInstall] = useState(readPendingInstallResult);
  const [uploadOpen, setUploadOpen] = useState(pendingInstall !== null);
  /** Bumped after an upload so the disk listing (and its "restart to load" notice) is re-read. */
  const [reloadKey, setReloadKey] = useState(0);
  /** The newest version of each plugin that the marketplace has live (read from the plugin's GitHub release), shown beside the installed one. */
  const [latestVersions, setLatestVersions] = useState<Record<string, string>>({});
  /** Every stored key, `{ [pluginId]: key }`, as the `rwp_plugin_licenses` option holds them. */
  const [licenseKeys, setLicenseKeys] = useState<Record<string, string>>({});
  /**
   * The host's verdict per plugin. A plugin with no entry is one the host did not report on - free,
   * unless it is one of the four sold plugins, which stay locked until an entry says otherwise.
   */
  const [licenseReports, setLicenseReports] = useState<Record<string, PluginLicenseReport>>({});
  /** True once `licenseReports` was read for the current rows: automatic activation waits for it (a sold plugin needs its verdict). */
  const [reportsReady, setReportsReady] = useState(false);
  /** Automatic activation runs once per load of this screen, never in a loop. */
  const autoActivationRun = useRef(-1);
  /** The key being typed, per plugin: a draft, so a saved key is not overwritten by a re-read. */
  const [licenseDrafts, setLicenseDrafts] = useState<Record<string, string>>({});
  /** The plugin whose key field is open, or `''` when the table is compact. */
  const [licenseOpenId, setLicenseOpenId] = useState('');
  const [licenseSavingId, setLicenseSavingId] = useState('');
  /** The update check (platform owner only): the header's Check for updates, and each row's Update button. */
  const updates = usePluginUpdates();
  // An update was just committed: read the versions in the repository again, so the table shows the new ones at once.
  const appliedSha = updates.applied?.sha || '';
  useEffect(() => {
    if (appliedSha) setReloadKey((value) => value + 1);
  }, [appliedSha]);

  /**
   * The table's truth: a sold plugin whose key does not verify is **inactive**, whatever its row says.
   *
   * `licenseReports` starts empty, so the first paint already shows one of the four as Inactive instead
   * of flipping a moment later - a row left `active` by an earlier visit can never sit beside a
   * **Locked** badge. The verdict is `pluginActivationLocked`, the same predicate `server/plugins.mjs`
   * applies through `licensedActivePluginIds`, so the table and the gate cannot disagree; "no report
   * yet" is passed through as `undefined`, and unverified is locked. `App.tsx` applies the same rule at
   * boot but tolerates a failed request, because a public page must not lose a renderer to one.
   *
   * This decides what is painted and what may be clicked, not what is stored - the write-back effect
   * below stores the correction, so a failed read cannot quietly take away a stored choice. Filter
   * counts, the Activate button and the Delete guard all read these rows, so a screen cannot show a
   * plugin as Inactive and then refuse to act on it because a hidden column says Active.
   */
  const rows = useMemo(() => plugins.map((plugin) => (
    pluginActivationLocked(plugin.plugin_id, licenseReports[plugin.plugin_id]?.licensed)
      ? { ...plugin, active: false }
      : plugin
  )), [plugins, licenseReports]);
  /** Plugin ids whose forced-inactive state is being written back, so a re-render cannot write twice. */
  const correcting = useRef(new Set<string>());

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((plugin) =>
      (statusFilter === 'all' || (statusFilter === 'active') === Boolean(plugin.active))
      && (!term || [plugin.name, plugin.plugin_id, plugin.description, plugin.author, plugin.version]
        .filter(Boolean).join(' ').toLowerCase().includes(term)));
  }, [rows, search, statusFilter]);
  const visibleIds = useMemo(() => visible.map((plugin) => plugin.plugin_id), [visible]);
  const selection = useBulkSelection(visibleIds);
  const activeCount = rows.filter((plugin) => plugin.active).length;

  useEffect(() => rwp.subscribe(() => refresh((value) => value + 1)), []);

  useEffect(() => {
    const ids = plugins.map((plugin) => plugin.plugin_id);
    if (!ids.length) return undefined;
    let current = true;
    latestPluginVersions(ids)
      .then((answer) => { if (current) setLatestVersions(Object.fromEntries(Object.entries(answer.latest).map(([id, row]) => [id, row.version]))); })
      .catch(() => undefined); // Not the owner, or the marketplace is unreachable: the table simply shows what is installed.
    return () => { current = false; };
    // The ids are what matters; the rows change on every toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugins.map((plugin) => plugin.plugin_id).join(',')]);

  useEffect(() => {
    let mounted = true;
    setReportsReady(false);
    const loadPlugins = async () => {
      const supabase = client;
      const registeredPlugins = rwp.getPlugins();
      const [{ data: sessionData }, { data: existingRows, error: existingError }, { data: activeRow, error: activeError }] = await Promise.all([
        supabase.auth.getSession(),
        supabase.from('plugins').select('plugin_id,active').eq('source', 'bundled'),
        supabase.from('options').select('option_value').eq('option_name', activationOption).maybeSingle(),
      ]);
      if (existingError) throw existingError;
      if (activeError) throw activeError;
      const diskFiles = await fetchPluginFiles(sessionData.session?.access_token);
      // The version a plugin has is the one in `plugins/<id>/manifest.json` of the repository this site deploys from, read live from GitHub (the
      // owner's site: react-wp-dev-edition; a client's: its own repository). It says what is installed before the rebuild finishes, and a note
      // under it says when the running build differs. When the site is not connected or GitHub cannot be read, the folder on disk, then the build, answer.
      const committed = new Map<string, string>();
      try {
        for (const row of (await committedPluginVersions()).plugins) committed.set(row.id, row.version);
      } catch {
        // Not connected, or GitHub could not be reached.
      }
      // Like WordPress, a plugin is installed while its folder exists. The running build can still
      // contain a folder deleted since it was built (npm start), so the disk listing decides.
      const visiblePlugins = diskFiles.available
        ? registeredPlugins.filter((plugin) => diskFiles.onDisk.includes(plugin.id))
        : registeredPlugins;
      registeredPlugins
        .filter((plugin) => plugin.active && !visiblePlugins.includes(plugin))
        .forEach((plugin) => rwp.deactivatePlugin(plugin.id));
      const registeredIds = visiblePlugins.map((plugin) => plugin.id);
      const pluginFiles: PluginFiles = {
        ...diskFiles,
        notBuilt: diskFiles.plugins.filter((plugin) => !registeredPlugins.some((registered) => registered.id === plugin.id)),
      };
      // No option yet means the free plugins are active and the four sold ones are not
      // (`defaultActivePluginIds`, which App.tsx and server/plugins.mjs apply the same way); otherwise
      // new plugins start inactive.
      const storedActiveIds = activeRow ? readOptionIds(activeRow.option_value) : null;
      const existingById = new Map((existingRows || []).map((row) => [row.plugin_id, row]));
      // The version of a plugin is the one in its folder's manifest.json (what is installed), not the one the running build was made with:
      // after a plugin is updated on disk or from GitHub, the table must say so before the next rebuild.
      const installedVersion = (plugin: { id: string; version: string }) => committed.get(plugin.id)
        || diskFiles.plugins.find((item) => item.id === plugin.id)?.version
        || plugin.version;
      const metadata = visiblePlugins.map((plugin) => ({
        plugin_id: plugin.id,
        name: plugin.name,
        version: installedVersion(plugin),
        author: plugin.author || null,
        description: plugin.description || '',
        folder: `plugins/${diskFiles.plugins.find((item) => item.id === plugin.id)?.folder || plugin.id}`,
        source: 'bundled',
      }));
      const newRows = metadata
        .filter((plugin) => !existingById.has(plugin.plugin_id))
        .map((plugin) => ({
          ...plugin,
          active: storedActiveIds === null
            ? !isCommercialPlugin(plugin.plugin_id)
            : storedActiveIds.includes(plugin.plugin_id),
        }));
      if (newRows.length > 0) {
        // Idempotent on purpose: this effect can run twice at once (React StrictMode mounts twice), and
        // both runs see the same new folder. A plain insert made the second run fail on the primary key
        // (23505) and the first visit showed an error. A row that already exists is left exactly as it is,
        // so its `active` value is never overwritten here.
        const { error: insertError } = await supabase
          .from('plugins')
          .upsert(newRows, { onConflict: 'plugin_id', ignoreDuplicates: true });
        if (insertError) throw insertError;
      }
      for (const plugin of metadata.filter((item) => existingById.has(item.plugin_id))) {
        const { error: updateError } = await supabase
          .from('plugins')
          .update({
            name: plugin.name,
            version: plugin.version,
            author: plugin.author,
            description: plugin.description,
            folder: plugin.folder,
            source: plugin.source,
            updated_at: new Date().toISOString(),
          })
          .eq('plugin_id', plugin.plugin_id);
        if (updateError) throw updateError;
      }
      const staleIds = (existingRows || [])
        .map((row) => row.plugin_id)
        .filter((pluginId) => !registeredIds.includes(pluginId));
      if (staleIds.length > 0) {
        const { error: deleteError } = await supabase
          .from('plugins')
          .delete()
          .eq('source', 'bundled')
          .in('plugin_id', staleIds);
        if (deleteError) throw deleteError;
      }
      const { data: rows, error: rowsError } = await supabase.from('plugins').select('*').order('name');
      if (rowsError) throw rowsError;
      const ids = storedActiveIds ?? defaultActivePluginIds(registeredIds);
      const currentIds = ids.filter((id) => registeredIds.includes(id));
      if (storedActiveIds && currentIds.length !== ids.length) await updateOption(activationOption, currentIds);
      const dbRows = ((rows || []) as PluginRow[]).filter((row) => row.source !== 'bundled' || registeredIds.includes(row.plugin_id));
      const registeredById = new Map(registeredPlugins.map((plugin) => [plugin.id, plugin]));
      const mergedRows = dbRows.map((row) => ({
        ...row,
        ...(registeredById.get(row.plugin_id) || {}),
        version: installedVersion({ id: row.plugin_id, version: registeredById.get(row.plugin_id)?.version || row.version }),
        built_version: registeredById.get(row.plugin_id) && registeredById.get(row.plugin_id)!.version !== installedVersion({ id: row.plugin_id, version: registeredById.get(row.plugin_id)!.version }) ? registeredById.get(row.plugin_id)!.version : undefined,
        id: row.plugin_id,
        active: row.active,
      }));
      return { ids: currentIds, registeredPlugins: visiblePlugins, mergedRows, pluginFiles };
    };
    loadPlugins().then(({ ids, registeredPlugins, mergedRows, pluginFiles }) => {
        if (!mounted) return;
        setFiles(pluginFiles);
        setActiveIds(ids);
        setPlugins(mergedRows);
        registeredPlugins.forEach((plugin) => {
          const row = mergedRows.find((item) => item.plugin_id === plugin.id);
          // A sold plugin is never switched on from a stored row: the row can be out of date and the key
          // can have lapsed. Its license report is what decides, `rows` paints that verdict, and App.tsx
          // has already applied the same rule at boot - so this only ever switches free plugins on.
          if (row?.active && !plugin.active && !isCommercialPlugin(plugin.id)) rwp.activatePlugin(plugin.id);
          if (!row?.active && plugin.active) rwp.deactivatePlugin(plugin.id);
        });
        // The runtime flag is what actually runs, so a free plugin's row follows it. A sold plugin keeps
        // the stored value instead: what runs for it is `rows` (forced by its license report), and keeping
        // the stored truth here is what lets the write-back effect below see - and fix - a row that
        // disagrees with its verdict. Overwriting it with the runtime "off" would hide that disagreement.
        setPlugins(mergedRows.map((row) => {
          if (isCommercialPlugin(row.plugin_id)) return row;
          const runtime = rwp.getPlugins().find((plugin) => plugin.id === row.plugin_id)?.active;
          return { ...row, active: runtime ?? row.active };
        }));
      })
      .catch((loadError: unknown) => {
        if (mounted) {
          // A database error is a plain object, not an Error, so describeDbError gives its real text.
          const message = describeDbError(loadError);
          setError(
            message.includes('relation') && message.includes('plugins')
              ? 'The plugins table is missing. Run supabase/schema.sql in the Supabase SQL Editor, then reload this page.'
              : message,
          );
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [reloadKey]);

  const describe = (list: PluginRow[]) => (list.length === 1 ? list[0].name : `${list.length} plugins`);

  /**
   * The stored keys and the host's verdict on each one.
   *
   * Two reads rather than one: the keys come from the options row this screen may write, and the verdict
   * comes from the server, which is the only side that can check a signature. A plugin whose report
   * cannot be fetched keeps no entry, which for one of the four sold plugins means locked (`rows`) and
   * for anything else means free - the gate is in the server either way.
   */
  useEffect(() => {
    if (loading) return;
    let mounted = true;
    void (async () => {
      const stored = readPluginLicenses(await getOption<Record<string, string>>(PLUGIN_LICENSES_OPTION, {}));
      const reports: Record<string, PluginLicenseReport> = {};
      await Promise.all(plugins.map(async (plugin) => {
        const report = await fetchPluginLicense(plugin.plugin_id);
        if (report) reports[plugin.plugin_id] = report;
      }));
      if (!mounted) return;
      setLicenseKeys(stored);
      setLicenseReports(reports);
      setReportsReady(true);
    })();
    return () => { mounted = false; };
  }, [loading, plugins]);

  /**
   * Writes the forced state back: a sold plugin whose key does not verify is stored inactive.
   *
   * `rows` already paints it that way and the server refuses its routes, so this is what stops the
   * stored state from disagreeing with both - the `plugins` row and `rwp_active_plugins` are switched
   * off, the plugin's own deactivation hooks run, and every screen and every boot from here reads one
   * answer. It runs in the browser rather than in `server/plugins.mjs` because that server holds the
   * publishable key, which may not write `options`; the administrator's own token, which got them to
   * this screen, may.
   *
   * Only a settled verdict is written. No report at all (the host did not answer) and `unknown` (the
   * license option could not be read) say nothing about the key, so the row is left exactly as the
   * administrator left it - a key store that is briefly unreadable must not switch a paying site's shop
   * off. The Activate button is disabled for the same rows, so this is a correction, not a race.
   */
  useEffect(() => {
    if (loading) return;
    const stale = plugins.filter((plugin) => {
      const report = licenseReports[plugin.plugin_id];
      return plugin.active && Boolean(report?.required) && !report?.licensed && report?.status !== 'unknown';
    });
    const ids = stale
      .map((plugin) => plugin.plugin_id)
      .filter((pluginId) => !correcting.current.has(pluginId));
    if (!ids.length) return;
    ids.forEach((pluginId) => correcting.current.add(pluginId));
    let mounted = true;
    void (async () => {
      const supabase = client;
      try {
        const { data, error: updateError } = await supabase
          .from('plugins')
          .update({ active: false, updated_at: new Date().toISOString() })
          .in('plugin_id', ids)
          .select('plugin_id');
        if (updateError) throw updateError;
        if ((data || []).length < ids.length) {
          throw new Error(`The database switched off ${(data || []).length} of ${ids.length} plugin rows: row level security skipped the rest. Managing plugins needs the activate_plugins capability.`);
        }
        const nextIds = activeIds.filter((id) => !ids.includes(id));
        if (!(await updateOption(activationOption, nextIds))) {
          throw new Error('The plugins were switched off in the table, but the activation state could not be saved.');
        }
        ids.forEach((id) => rwp.deactivatePlugin(id));
        if (!mounted) return;
        setActiveIds(nextIds);
        setPlugins((current) => current.map((item) => (ids.includes(item.plugin_id) ? { ...item, active: false } : item)));
        const names = plugins.filter((plugin) => ids.includes(plugin.plugin_id));
        setFeedback(`${describe(names)} ${names.length === 1 ? 'was' : 'were'} switched off: ${names.length === 1 ? 'its license key does not verify' : 'their license keys do not verify'}, and a sold plugin stays inactive until one does. Save a valid key in the License column to activate ${names.length === 1 ? 'it' : 'them'} again.`);
      } catch (syncError: unknown) {
        if (mounted) setError(syncError instanceof Error ? syncError.message : describeDbError(syncError));
      } finally {
        ids.forEach((pluginId) => correcting.current.delete(pluginId));
      }
    })();
    return () => { mounted = false; };
  }, [loading, plugins, licenseReports, activeIds]);

  /**
   * Stores one plugin's key, or removes it when the field is left empty.
   *
   * The whole `rwp_plugin_licenses` option is rewritten because it is one row: a per-plugin write would
   * race another administrator's and lose whichever saved first. The key is checked here for its shape
   * and for the plugin it names - an obvious typo should not need a round trip - and the *server* is
   * asked whether it verifies, since only it holds the signing secret. It does not gate anything else:
   * the plugin's own routes answer 402 until the verdict is `licensed`.
   */
  const saveLicense = async (plugin: PluginRow) => {
    const pasted = pluginLicenseKeyFrom(licenseDrafts[plugin.plugin_id] ?? '');
    setError('');
    setFeedback('');
    if (pasted) {
      const parts = pluginLicenseParts(pasted);
      if (!parts) {
        setError(isLegacyPluginLicenseKey(pasted)
          ? 'That is an old-format (RWP1) key, which is no longer accepted. Request a replacement RWP2 key from your vendor or at react-wp.com/plugins.'
          : 'That is not a license key: a key reads RWP2-ADDON-YYYYMMDD-SERIAL-SIGNATURE (about 140 characters). Paste it whole.');
        return;
      }
      const addon = pluginLicenseAddonFor(plugin.plugin_id);
      if (parts.addon !== addon) {
        setError(`That key was issued for ${parts.addon}, not for ${plugin.name} (${addon}). Paste the key this plugin was issued.`);
        return;
      }
    }
    setLicenseSavingId(plugin.plugin_id);
    try {
      const next = { ...licenseKeys };
      if (pasted) next[plugin.plugin_id] = pasted;
      else delete next[plugin.plugin_id];
      if (!(await updateOption(PLUGIN_LICENSES_OPTION, next))) {
        throw new Error('The key could not be stored. Sign in again as an administrator and retry.');
      }
      setLicenseKeys(next);
      setLicenseDrafts((current) => ({ ...current, [plugin.plugin_id]: '' }));
      const report = await fetchPluginLicense(plugin.plugin_id);
      setLicenseReports((current) => {
        const merged = { ...current };
        if (report) merged[plugin.plugin_id] = report;
        else delete merged[plugin.plugin_id];
        return merged;
      });
      setFeedback(report
        ? `${plugin.name}: ${report.message}`
        : `${plugin.name}: the key was saved, but this host reports no license verdict for it, so the plugin stays inactive until it does.`);
      if (report?.licensed) setLicenseOpenId('');
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : describeDbError(saveError));
    } finally {
      setLicenseSavingId('');
    }
  };

  /**
   * Activates or deactivates several plugins with one write to the table and one to the option.
   *
   * Activation is refused for a sold plugin whose key is not in place. The refusal is not the gate -
   * the plugin's own routes answer 402 until the key verifies, and that is checked on the server where
   * a browser cannot talk it round - but switching on a plugin that can only answer 402 leaves a site
   * with a shop on the menu and a 402 behind it, so the answer here is the key field plus where to get
   * a key, not an "Active" badge that lies.
   *
   * The test is `pluginActivationLocked`, the same one behind the row's badge, so the bulk action and the
   * disabled per-row button cannot disagree: a report that never arrived counts as no key, because a host
   * that cannot verify one cannot say the plugin is licensed either.
   */
  const setActive = async (targets: PluginRow[], nextActive: boolean): Promise<boolean> => {
    const changing = targets.filter((plugin) => plugin.active !== nextActive);
    if (!changing.length) {
      setFeedback(`${describe(targets)} ${targets.length === 1 ? 'is' : 'are'} already ${nextActive ? 'active' : 'inactive'}.`);
      return true;
    }
    if (nextActive) {
      const locked = changing.filter((plugin) => (
        pluginActivationLocked(plugin.plugin_id, licenseReports[plugin.plugin_id]?.licensed)
      ));
      if (locked.length) {
        const names = locked.map((plugin) => `${plugin.name} (${pluginLicenseAddonFor(plugin.plugin_id)})`).join(', ');
        setFeedback('');
        setError(`${names} ${locked.length === 1 ? 'is' : 'are'} sold separately and no key in place checks out, so ${locked.length === 1 ? 'it' : 'they'} cannot be activated yet. Paste the key in the License column, or buy one at ${SHOP_URL}.`);
        setLicenseOpenId(locked[0].plugin_id);
        return false;
      }
    }
    const ids = changing.map((plugin) => plugin.plugin_id);
    setSavingId(changing.length === 1 ? ids[0] : 'bulk');
    setError('');
    setFeedback('');
    const nextIds = nextActive
      ? [...new Set([...activeIds, ...ids])]
      : activeIds.filter((id) => !ids.includes(id));
    const notes: string[] = [];
    try {
      // Plugin tables are created on activation, not at install time, so a site that never
      // enables the shop never gets its twenty tables. schema.sql is re-runnable by contract, so
      // activating an already-provisioned plugin is a no-op rather than an error.
      if (nextActive) {
        let schemaChanged = false;
        for (const plugin of changing) {
          try {
            const result = await installPluginSchema(plugin.plugin_id);
            if (result.installed && !result.skipped) schemaChanged = true;
            if (result.created?.length) {
              notes.push(`${plugin.name}: created ${result.created.join(', ')}.`);
            }
            if (result.stillMissing?.length) {
              // The SQL ran but did not produce what the manifest promised: worth saying out loud
              // rather than letting the plugin fail later with a "relation does not exist".
              notes.push(`${plugin.name}: schema.sql ran but ${result.stillMissing.join(', ')} ${result.stillMissing.length === 1 ? 'is' : 'are'} still missing.`);
            }
            if (result.installed === false && result.reason !== 'no-schema') {
              notes.push(`${plugin.name}: ${result.message || `its database tables were not created (${result.reason || 'no reason given'}).`}`);
            }
          } catch (schemaError: unknown) {
            // Provisioning is a convenience on top of activation, never a condition for it: what
            // "active" means is the plugin row below plus the option after it, and both writes are
            // still to come. So a backend that cannot run the SQL (SQLite, MySQL), a server holding no
            // database credentials, and a static host with no endpoint at all get the same answer —
            // activate, and say in the same breath which tables are missing and why. Refusing here is
            // what left a libsql checkout unable to switch the plugin on at all, with a message about
            // SUPABASE_DB_URL that could not have helped: the plugin's own screens name the migration,
            // and they can only be reached once it is active.
            notes.push(`${plugin.name}: its database tables were not created. ${
              schemaError instanceof Error ? schemaError.message : String(schemaError)}`);
          }
        }
        // New database objects make PostgREST rebuild its schema cache, and until it is done every read
        // and write answers 503 (PGRST002). Writing the activation state into that gap would leave the
        // tables created and the plugin switched off.
        if (schemaChanged) {
          setFeedback('The database changed. Waiting for its API to finish reloading…');
          if (!(await waitForDatabaseApi())) {
            throw new Error('The database was updated, but its API is still rebuilding its schema cache, so the plugin was not switched on yet. Nothing is lost: wait a minute and activate it again.');
          }
          setFeedback('');
        }
      }
      const supabase = client;
      const { data, error: updateError } = await supabase
        .from('plugins')
        .update({ active: nextActive, updated_at: new Date().toISOString() })
        .in('plugin_id', ids)
        .select('plugin_id');
      if (updateError) throw updateError;
      if ((data || []).length < ids.length) {
        throw new Error(`The database updated ${(data || []).length} of ${ids.length} plugin rows: row level security skipped the rest. Managing plugins needs the activate_plugins capability.`);
      }
      const saved = await updateOption(activationOption, nextIds);
      if (!saved) throw new Error('Plugin activation state could not be saved.');
      ids.forEach((id) => (nextActive ? rwp.activatePlugin(id) : rwp.deactivatePlugin(id)));
      setActiveIds(nextIds);
      setPlugins((current) => current.map((item) => ids.includes(item.plugin_id) ? { ...item, active: nextActive } : item));
      setFeedback([`${describe(changing)} ${nextActive ? 'activated' : 'deactivated'}.`, ...notes].join(' '));
      selection.clear();
      return true;
    } catch (toggleError: unknown) {
      setError(toggleError instanceof Error ? toggleError.message : describeDbError(toggleError));
      return false;
    } finally {
      setSavingId('');
    }
  };

  /**
   * Plugins a licence sync installed by itself (react-wp.com purchases, with the site's consent to automatic installs) arrive switched
   * off, because the commit is not live until Vercel has deployed it. They are switched on here, by the same `setActive` as the
   * Activate button (licence check, `schema.sql`, the row and `rwp_active_plugins`), the first time this screen loads a build that
   * carries them. A plugin not in this build yet stays waiting; one that is already active is simply taken off the list; one a key
   * locks is left for the owner (its row says why). The server forgets an entry after 14 days.
   */
  useEffect(() => {
    if (loading || !reportsReady || autoActivationRun.current === reloadKey) return;
    autoActivationRun.current = reloadKey;
    void (async () => {
      const { status, answer } = await callLink('', 'GET');
      const waiting = status === 200 ? answer.link?.autoActivate || [] : [];
      if (!waiting.length) return;
      const present = plugins.filter((plugin) => waiting.includes(plugin.plugin_id));
      const already = present.filter((plugin) => plugin.active).map((plugin) => plugin.plugin_id);
      const targets = present.filter((plugin) => !plugin.active
        && !pluginActivationLocked(plugin.plugin_id, licenseReports[plugin.plugin_id]?.licensed));
      const activated = targets.length && await setActive(targets, true) ? targets.map((plugin) => plugin.plugin_id) : [];
      const done = [...already, ...activated];
      if (done.length) await callLink('/auto-activated', 'POST', { plugins: done });
    })();
    // setActive and the rows are read as they are when the reports arrive; the ref keeps this to one run per load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, reportsReady, reloadKey]);

  const deletePlugins = async (targets: PluginRow[]) => {
    if (!targets.length) return;
    setError('');
    setFeedback('');
    if (!files.available) {
      setError(`Plugin files cannot be deleted here: ${files.reason}`);
      return;
    }
    const active = targets.filter((plugin) => plugin.active);
    if (active.length) {
      setError(`Deactivate ${describe(active)} before deleting ${active.length === 1 ? 'it' : 'them'}.`);
      return;
    }
    const question = targets.length === 1
      ? `Delete "${targets[0].name}"? This permanently removes the plugins/${targets[0].plugin_id} folder from the server.`
      : `Delete ${targets.length} plugins? This permanently removes their folders from plugins/ on the server.`;
    if (!window.confirm(question)) return;
    setDeletingId(targets.length === 1 ? targets[0].plugin_id : 'bulk');
    const deletedIds: string[] = [];
    const failures: string[] = [];
    try {
      const supabase = client;
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Your session has expired. Sign in again.');
      for (const plugin of targets) {
        const response = await fetch('/api/plugin-files/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ id: plugin.plugin_id }),
        });
        const body = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) {
          failures.push(body.error || `Deleting ${plugin.name} failed: HTTP ${response.status}.`);
          continue;
        }
        deletedIds.push(plugin.plugin_id);
      }
      if (deletedIds.length) {
        const { error: deleteError } = await supabase.from('plugins').delete().in('plugin_id', deletedIds);
        if (deleteError) failures.push(`The folders were deleted, but their rows in the plugins table were not: ${describeDbError(deleteError)}`);
        setPlugins((current) => current.filter((item) => !deletedIds.includes(item.plugin_id)));
        setFiles((current) => ({ ...current, onDisk: current.onDisk.filter((id) => !deletedIds.includes(id)) }));
        const deleted = targets.filter((plugin) => deletedIds.includes(plugin.plugin_id));
        setFeedback(`${describe(deleted)} ${deleted.length === 1 ? 'was' : 'were'} deleted.`);
        selection.clear();
      }
      if (failures.length) setError(failures.join(' '));
    } catch (deleteError: unknown) {
      setError(deleteError instanceof Error ? deleteError.message : describeDbError(deleteError));
    } finally {
      setDeletingId('');
    }
  };

  const onBulk = (action: string, ids: string[]) => {
    const targets = rows.filter((plugin) => ids.includes(plugin.plugin_id));
    if (action === 'activate') void setActive(targets, true);
    if (action === 'deactivate') void setActive(targets, false);
    if (action === 'delete') void deletePlugins(targets);
  };

  const reloadPlugins = () => {
    window.location.reload();
  };

  if (loading) return <div className={styles.status} role="status">Loading plugins…</div>;

  return (
    <section className={styles.wrapper} aria-labelledby="plugins-heading">
      <div className={styles.heading}>
        <div>
          <h2 id="plugins-heading">Plugins</h2>
          <p>Add features to your site.</p>
          <div className={styles.headingActions}>
            {updates.owner && (
              <button
                type="button"
                className={styles.checkUpdates}
                onClick={() => void updates.check()}
                disabled={updates.busy !== ''}
                aria-busy={updates.checking}
                title="Ask for the newest version of every plugin on this site. Nothing is installed until you press Update."
              >
                <RefreshCw size={15} aria-hidden="true" className={updates.checking ? styles.spin : undefined} />
                {updates.checking ? 'Checking…' : 'Check for updates'}
              </button>
            )}
            <button type="button" className={styles.upload} onClick={() => setUploadOpen(true)}>
              <Upload size={15} aria-hidden="true" />Upload plugin
            </button>
            <button type="button" className={styles.refresh} onClick={reloadPlugins} title="Reload this page">
              <RotateCw size={15} aria-hidden="true" />Refresh
            </button>
          </div>
        </div>
      </div>
      {(() => {
        const offline = Object.values(licenseReports).find((report) => report.degraded && report.offlineUntil);
        return offline ? (
          <p className={styles.offlineNotice} role="status">
            The licence keys could not be read just now, so your plugins are running on the last good check. They keep working
            until {new Date(offline.offlineUntil as string).toLocaleString()}; if the problem is not fixed by then, paid plugins lock.
            Check the database connection.
          </p>
        ) : null;
      })()}
      <LicenseLinkPanel onChanged={() => setReloadKey((key) => key + 1)} />
      <PluginUpdatesPanel updates={updates} inTable={visibleIds} />
      {updates.confirming && <PluginUpdateDialog updates={updates} />}
      {uploadOpen && (
        <PluginUploadModal
          initialResult={pendingInstall}
          onClose={() => setUploadOpen(false)}
          onInstalled={(installed) => {
            setError('');
            setFeedback(`${installed.plugin.name} ${installed.plugin.version} was uploaded. It appears in this list as inactive once the site has been rebuilt.`);
            setReloadKey((value) => value + 1);
          }}
        />
      )}
      {uninstalling && (
        <PluginUninstallModal
          plugin={uninstalling}
          onDeactivate={async () => { await setActive([uninstalling], false); }}
          onClose={() => setUninstalling(null)}
          onFinished={(summary) => {
            setUninstalling(null);
            setError('');
            setFeedback(summary);
            // The folder and possibly its tables are gone; re-read both listings rather than
            // patching state that no longer matches the server.
            setReloadKey((value) => value + 1);
          }}
        />
      )}
      {details && (
        <PluginDetailsModal plugin={details} onClose={() => setDetails(null)} />
      )}
      {error && <div className={styles.error} role="alert">{error}</div>}
      {feedback && <div className={styles.feedback} role="status">{feedback}</div>}
      <details className={styles.help}>
        <summary>How plugins work</summary>
        <ul>
          <li><strong>Activate</strong> switches a plugin on for everyone who manages this site. <strong>Uninstall</strong> removes it and asks what should happen to its data.</li>
          <li>Page Builder, Shop, Chat and Code Snippets are sold on react-wp.com. Connect this site to your account and what you buy installs here by itself; each one needs its licence to be switched on.</li>
          <li>If a licence stops being valid, that plugin switches itself off until it is renewed. Everything else keeps working.</li>
        </ul>
        <p>Need a licence? <a className={styles.shopLink} href={SHOP_URL} target="_blank" rel="noreferrer noopener">Buy one on react-wp.com</a>.</p>
      </details>
      {files.notBuilt.length > 0 && (
        <div className={styles.notice} role="status">
          Found {files.notBuilt.map((plugin) => `${plugin.name} (plugins/${plugin.folder})`).join(', ')} on disk, but the running site was built without {files.notBuilt.length === 1 ? 'it' : 'them'}. Restart the server with <code>npm start</code> (which rebuilds) and {files.notBuilt.length === 1 ? 'it' : 'they'} will appear here as inactive. Under <code>npm run dev</code>, reload this page.
        </div>
      )}
      {files.problems.length > 0 && (
        <div className={styles.error} role="alert">{files.problems.join(' ')}</div>
      )}
      {plugins.length === 0 ? (
        <div className={styles.empty}>
          <strong>No plugins yet</strong>
          <span>Browse the marketplace, or upload a plugin you already have.</span>
          <div className={styles.emptyActions}>
            <a className={styles.upload} href="/admin?section=plugins&tab=marketplace">Browse the marketplace</a>
            <button type="button" className={styles.refresh} onClick={() => setUploadOpen(true)}>Upload a plugin</button>
          </div>
        </div>
      ) : (
        <div className={styles.list}>
          <div className={styles.filters}>
            <div className={styles.filterTabs} role="tablist" aria-label="Filter plugins">
              {([['all', `All (${plugins.length})`], ['active', `Active (${activeCount})`], ['inactive', `Inactive (${plugins.length - activeCount})`]] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={statusFilter === id}
                  className={statusFilter === id ? styles.filterActive : styles.filter}
                  onClick={() => setStatusFilter(id)}>{label}</button>
              ))}
            </div>
            <input type="search" className={styles.search} value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder="Search plugins…" aria-label="Search plugins" />
          </div>
          <BulkBar selection={selection} total={visible.length} noun="plugins"
            busy={savingId === 'bulk' || deletingId === 'bulk' ? 'working' : ''}
            actions={[
              { id: 'activate', label: 'Activate', tone: 'primary', hidden: statusFilter === 'active' },
              { id: 'deactivate', label: 'Deactivate', hidden: statusFilter === 'inactive' },
              // Folders only. Anything touching plugin data goes through the per-plugin
              // Uninstall dialog, which is where the backup and wipe choices live.
              { id: 'delete', label: 'Delete files', tone: 'danger', hidden: !files.available },
            ]}
            onAction={onBulk} />
          {visible.length === 0 && <div className={styles.empty}><strong>No plugins match</strong><span>Try another search or filter.</span></div>}
          {visible.length > 0 && <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr><th className={styles.checkCell}><SelectAllCheckbox selection={selection} total={visible.length} /></th><th>Plugin</th><th>Version</th><th>Status</th><th>License</th><th className={styles.actionsHead}>Actions</th></tr>
              </thead>
              <tbody>
                {visible.map((plugin) => {
                  const report = licenseReports[plugin.plugin_id];
                  const open = licenseOpenId === plugin.plugin_id;
                  // One of the four is locked until a report says its key verifies. `isCommercialPlugin`
                  // rather than `report.required`, so a host that answered nothing shows **Locked** rather
                  // than **Free** - the plugin is sold either way, and a free plugin is never locked by a
                  // missing answer.
                  const needsKey = isCommercialPlugin(plugin.plugin_id) || Boolean(report?.required);
                  const unlocked = Boolean(report?.licensed);
                  const locked = needsKey && !unlocked;
                  const grace = report?.status === 'grace';
                  const expiresSoon = unlocked && !grace && (report?.daysLeft ?? 999) <= 30;
                  // The check's answer when it has one; until then the marketplace's quick answer (`latestVersions`) already says
                  // that a newer version exists, so the row shows it at once and the Update button follows when the check is in.
                  const pending = updates.pendingFor(plugin.plugin_id);
                  const hinted = latestVersions[plugin.plugin_id] && compareVersions(latestVersions[plugin.plugin_id], plugin.version) > 0
                    ? latestVersions[plugin.plugin_id]
                    : '';
                  const newer = pending?.latest || hinted;
                  const rowBusy = savingId === plugin.plugin_id || deletingId === plugin.plugin_id || updates.busy === plugin.plugin_id;
                  const rowClass = [
                    plugin.active ? styles.rowActive : '',
                    selection.isSelected(plugin.plugin_id) ? styles.rowSelected : '',
                  ].filter(Boolean).join(' ');
                  return (
                    <Fragment key={plugin.plugin_id}>
                      <tr className={rowClass || undefined}>
                        <td className={styles.checkCell}><RowCheckbox selection={selection} id={plugin.plugin_id} label={plugin.name} /></td>
                        <td>
                          <div className={styles.pluginInfo}>
                            <span className={plugin.active ? styles.icon : `${styles.icon} ${styles.iconMuted}`} aria-hidden="true"><Puzzle size={18} /></span>
                            <div className={styles.pluginText}>
                              <strong className={styles.pluginName}>{plugin.name}</strong>
                              <p className={styles.description}>{plugin.description || 'No description provided.'}</p>
                              <small className={styles.meta}>{plugin.author ? <>By {plugin.author}<span aria-hidden="true"> · </span></> : null}<code>{plugin.plugin_id}</code></small>
                            </div>
                          </div>
                        </td>
                        <td className={styles.versionCell}>
                          <span className={styles.version}>{plugin.version}</span>
                          {newer && (
                            <span
                              className={pending && !pending.ready ? `${styles.updatePill} ${styles.updatePillBlocked}` : styles.updatePill}
                              title={pending
                                ? (pending.ready ? `Version ${newer} is ready. Press Update to install it.` : pending.reason)
                                : `Version ${newer} is out. Check for updates to see whether it can be installed here.`}
                            >
                              <CircleArrowUp size={13} aria-hidden="true" />{newer} available
                            </span>
                          )}
                          {plugin.built_version && (
                            <small className={styles.versionNote} title="The running build was made with another version than the one in the repository. Rebuild (npm start) or redeploy to run the version shown.">
                              running {plugin.built_version}: rebuild needed
                            </small>
                          )}
                        </td>
                        <td>
                          <span className={plugin.active ? styles.active : styles.inactive}>
                            <span className={styles.dot} aria-hidden="true" />{plugin.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td>
                          {!needsKey ? (
                            <span
                              className={styles.licenseFree}
                              title={report?.message || 'This plugin has no server routes, so there is nothing to gate.'}
                            >
                              <Gift size={13} aria-hidden="true" />Free
                            </span>
                          ) : (
                            <div className={styles.licenseCell}>
                              <div className={styles.licenseState}>
                                <span
                                  className={grace ? styles.licenseGrace : unlocked ? styles.licenseUnlocked : styles.licenseLocked}
                                  title={report?.message || 'Sold separately: paste the key this plugin was issued.'}
                                >
                                  {grace ? <TriangleAlert size={13} aria-hidden="true" /> : unlocked ? <ShieldCheck size={13} aria-hidden="true" /> : <Lock size={13} aria-hidden="true" />}
                                  {grace ? 'Expired' : unlocked ? 'Unlocked' : 'Locked'}
                                </span>
                                {grace ? (
                                  <small className={styles.licenseWarn} role="status">
                                    Locks in {report?.graceDaysLeft} day{report?.graceDaysLeft === 1 ? '' : 's'}
                                  </small>
                                ) : unlocked && report?.expiresOn ? (
                                  <small className={expiresSoon ? styles.licenseWarn : styles.licenseExpiry}>
                                    <CalendarClock size={12} aria-hidden="true" />
                                    Valid to {report.expiresOn}
                                    {expiresSoon ? ` · ${report.daysLeft} day${report.daysLeft === 1 ? '' : 's'} left` : ''}
                                  </small>
                                ) : null}
                              </div>
                              {/*
                                The badge says what the state is; this is the named control that opens the key
                                field, because a customer looking for where to paste a key needs a button that
                                says what it does.
                              */}
                              <div className={styles.licenseActions}>
                                <button
                                  type="button"
                                  className={styles.enterKey}
                                  onClick={() => { setError(''); setLicenseOpenId(open ? '' : plugin.plugin_id); }}
                                  aria-expanded={open}
                                  aria-controls={`license-${plugin.plugin_id}`}
                                >
                                  <KeyRound size={13} aria-hidden="true" />
                                  {open ? 'Hide key field' : unlocked ? 'Change key' : 'Enter license key'}
                                </button>
                                {!unlocked || grace || expiresSoon ? (
                                  <a
                                    className={styles.shopLink}
                                    href={SHOP_URL}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                  >
                                    <ShoppingCart size={13} aria-hidden="true" />
                                    {unlocked ? 'Renew' : 'Buy a key'}
                                  </a>
                                ) : null}
                              </div>
                            </div>
                          )}
                        </td>
                        <td>
                          <div className={styles.actions}>
                            <div className={styles.actionGroup}>
                              {pending?.ready && (
                                <button
                                  type="button"
                                  className={styles.update}
                                  disabled={rowBusy || updates.busy !== ''}
                                  onClick={() => updates.updatePlugin(pending)}
                                  title={`Install ${plugin.name} ${pending.latest} (you have ${pending.installed})`}
                                >
                                  {updates.busy === plugin.plugin_id
                                    ? <LoaderCircle size={14} aria-hidden="true" className={styles.spin} />
                                    : <CircleArrowUp size={14} aria-hidden="true" />}
                                  {updates.busy === plugin.plugin_id ? 'Updating…' : 'Update'}
                                </button>
                              )}
                              <button
                                type="button"
                                className={plugin.active ? styles.deactivate : `${styles.activate}${locked ? ` ${styles.activateLocked}` : ''}`}
                                disabled={rowBusy || (!plugin.active && locked)}
                                onClick={() => void setActive([plugin], !plugin.active)}
                                title={!plugin.active && locked
                                  ? `Sold separately: save a key in the License column, then activate. Keys are sold at ${SHOP_URL}.`
                                  : undefined}
                              >
                                {plugin.active ? <PowerOff size={14} aria-hidden="true" /> : <Power size={14} aria-hidden="true" />}
                                {savingId === plugin.plugin_id ? 'Saving…' : plugin.active ? 'Deactivate' : 'Activate'}
                              </button>
                            </div>
                            <div className={styles.actionGroup}>
                              <button
                                type="button"
                                className={styles.details}
                                onClick={() => setDetails(plugin)}
                                title={`What ${plugin.name} does, and what it needs before it works`}
                              >
                                <Info size={14} aria-hidden="true" />Details
                              </button>
                              <button
                                type="button"
                                className={styles.delete}
                                disabled={rowBusy}
                                onClick={() => { setError(''); setFeedback(''); setUninstalling(plugin); }}
                              >
                                <Trash2 size={14} aria-hidden="true" />Uninstall
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                      {open ? (
                        <tr className={styles.licenseRow}>
                          <td colSpan={6}>
                            <form
                              className={styles.licenseForm}
                              onSubmit={(event) => { event.preventDefault(); void saveLicense(plugin); }}
                            >
                              <label htmlFor={`license-${plugin.plugin_id}`}>
                                License key for {plugin.name} ({pluginLicenseAddonFor(plugin.plugin_id)})
                              </label>
                              <div className={styles.licenseEntry}>
                                <input
                                  id={`license-${plugin.plugin_id}`}
                                  className={styles.licenseInput}
                                  value={licenseDrafts[plugin.plugin_id] ?? ''}
                                  onChange={(event) => setLicenseDrafts((current) => ({
                                    ...current,
                                    [plugin.plugin_id]: event.target.value,
                                  }))}
                                  placeholder={`RWP2-${pluginLicenseAddonFor(plugin.plugin_id)}-20270630-…`}
                                  autoComplete="off"
                                  spellCheck={false}
                                  inputMode="text"
                                  autoFocus
                                />
                                <button type="submit" className={styles.activate} disabled={licenseSavingId === plugin.plugin_id}>
                                  {licenseSavingId === plugin.plugin_id ? 'Saving…' : 'Save key'}
                                </button>
                                <button type="button" className={styles.deactivate} onClick={() => setLicenseOpenId('')}>
                                  Close
                                </button>
                              </div>
                              <p className={styles.licenseNote}>
                                {report
                                  ? licenseDetail(report)
                                  : 'This host did not report a license verdict for this plugin, so it cannot be activated until it does. The key is saved either way.'}
                              </p>
                              <p className={styles.licenseNote}>
                                Only this plugin is affected: everything else on the site, including setup, stays free.
                                Leave the field empty and save to remove the stored key.{' '}
                                <a className={styles.shopLink} href={SHOP_URL} target="_blank" rel="noreferrer noopener">
                                  Buy a license key
                                </a>{' '}
                                if you do not have one yet.
                              </p>
                            </form>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>}
        </div>
      )}
    </section>
  );
}
