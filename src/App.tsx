import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Client, Session } from './lib/db';
import PublicHome from './components/PublicHome';
import PublicContent from './components/PublicContent';
import AuthPage from './components/AuthPage';
import PublicChrome from './components/PublicChrome';
import PublicArchive, { archiveFromPath } from './components/PublicArchive';
import { preloadSiteTemplates } from './components/SiteTemplate';
import BootSplash from './components/BootSplash';
import { canAccessAdmin, canManageSettings, isPlatformOwner } from './lib/roles';
import { ensureSchemaUpdateOnce } from './lib/schemaUpdate';
import { loadCapabilityGrants } from './lib/capabilityGrants';
import { installDefaultContent } from './lib/defaultContent';
import { pageViewLink } from './lib/contentBulk';
import { accountPageByPath, accountTarget, signOutAndRedirect, type AccountPageKey } from './lib/account';
import { syncPreloader } from './lib/preloaderClient';
import { isStaticCapture } from './lib/staticSnapshot';
import { startSessionGovernor } from './lib/session';
import { useCurrentProfile } from './lib/profiles';
import { defaultActivePluginIds, fetchPluginLicenseReport, isCommercialPlugin } from './lib/pluginLicense';
import { describeDbError } from './lib/db';
import { bootDatabase, checkInstallOnServer, clearStoredSession, type BootFailure, type BootResult } from './lib/boot';
import { tryGetClient } from './lib/client';
import { clearBootCache, readBootCache, writeBootCache } from './lib/bootCache';
import {
  applyDocumentTitle, applySiteIcon, brandingFrom, defaultSettings, loadSettings, placeholderTitle,
  type SiteBranding, type SiteSettings as SiteSettingsValue, type ViewSiteTarget,
} from './lib/settings';
import { defaultAppSettings, injectTrackingScripts, loadAppSettings } from './lib/appSettings';
import { whenConsented } from './lib/cookieConsent';
import { loadCookieConsentSettings } from './lib/cookieConsentSettings';
import { buildAdminNavigation, resolveAdminLocation } from './lib/adminNavigation';
import { initThemePreview, loadTheme } from './lib/theme';
import { applyThemeDocument } from './components/theme/ThemeLayoutRenderer';
import { useAdminStatus } from './lib/adminStatus';
import { rwp } from './lib/rwp';
import { fireAdminHooks, fireBootHooks, fireLoadedHook, registerShutdownHook } from './lib/rwp-api/lifecycle';
import { HookSlot } from './core/HookSlot';
import { initI18n } from './lib/i18n';
import { initDatabaseTranslations } from './lib/translations';
import styles from './Dashboard.module.css';

// Admin screens and the Setup Wizard are separate chunks: a visitor reading the public site never downloads them.
const SetupWizard = lazy(() => import('./components/SetupWizard'));
const FirstRunSetup = lazy(() => import('./components/FirstRunSetup'));
const AuthConfirm = lazy(() => import('./components/auth/AuthConfirm'));
const AdminLayout = lazy(() => import('./components/AdminLayout'));
const AdminErrorBoundary = lazy(() => import('./components/AdminErrorBoundary'));
const SiteSettings = lazy(() => import('./components/SiteSettings'));
const MenusScreen = lazy(() => import('./components/MenusScreen'));
const CommentsManager = lazy(() => import('./components/CommentsManager'));
const ProfileManager = lazy(() => import('./components/ProfileManager'));
const PluginsManager = lazy(() => import('./components/PluginsManager'));
const AdminPluginsMarketplace = lazy(() => import('./components/AdminPluginsMarketplace'));
const MyPurchases = lazy(() => import('./components/MyPurchases'));
const PagesList = lazy(() => import('./components/PagesList'));
const PageEditor = lazy(() => import('./components/PageEditor'));
const CategoriesManager = lazy(() => import('./components/CategoriesManager'));
const MediaLibrary = lazy(() => import('./components/MediaLibrary'));
const UsersManager = lazy(() => import('./components/UsersManager'));

// Its own chunk: the Overview, Updates and Guide are only ever needed inside the admin.
const Dashboard = lazy(() => import('./components/dashboard/Dashboard'));
// Its own chunk too: dnd-kit and the code editor never reach the public bundle.
const ThemeEditor = lazy(() => import('./components/theme/ThemeEditor'));
// The built-in profile and dashboard, for /profile and /dashboard while no page is chosen for them.
const UserProfile = lazy(() => import('./components/auth/UserAccount').then((module) => ({ default: module.UserProfile })));
const UserDashboard = lazy(() => import('./components/auth/UserAccount').then((module) => ({ default: module.UserDashboard })));

// Read at import, before the Supabase client consumes and clears the hash of a reset-password link.
const arrivedFromRecoveryLink = /type=recovery/.test(window.location.hash);

const authModes: Partial<Record<AccountPageKey, 'login' | 'register' | 'lost_password'>> = {
  login: 'login', register: 'register', lost_password: 'lost_password',
};

/** What an account path shows when no page is chosen for it, or the chosen one is gone. */
function BuiltinAccountScreen({ page }: { page: AccountPageKey }) {
  const mode = authModes[page];
  if (mode) return <AuthPage mode={mode} />;
  return (
    <PublicChrome>
      <main style={{ padding: '0 16px' }}>
        <Suspense fallback={<p role="status">Loading…</p>}>{page === 'profile' ? <UserProfile /> : <UserDashboard />}</Suspense>
      </main>
    </PublicChrome>
  );
}

const readPluginIds = (value: string | null | undefined): string[] => {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * The sold plugins this browser saw active on its last visit. Only a head start: their license
 * reports are requested beside the read of `rwp_active_plugins` instead of after it, which takes one
 * round trip off every boot. What runs is still decided by the fresh option and fresh reports — a
 * hint that went stale only costs a request whose answer is ignored.
 */
const ACTIVE_LICENSED_HINT_KEY = 'rwp_licensed_plugins_hint';

const readLicensedHint = (): string[] => {
  try {
    return readPluginIds(window.localStorage.getItem(ACTIVE_LICENSED_HINT_KEY)).filter(isCommercialPlugin);
  } catch {
    return [];
  }
};

const writeLicensedHint = (ids: string[]) => {
  try {
    window.localStorage.setItem(ACTIVE_LICENSED_HINT_KEY, JSON.stringify(ids));
  } catch {
    // Full or blocked storage only costs the head start.
  }
};

type LicenseReport = { required?: boolean; licensed?: boolean; status?: string } | null;

const initializePlugins = async (supabase: Client) => {
  const reports = new Map<string, Promise<LicenseReport>>();
  const reportFor = (pluginId: string) => {
    if (!reports.has(pluginId)) reports.set(pluginId, fetchPluginLicenseReport(pluginId) as Promise<LicenseReport>);
    return reports.get(pluginId)!;
  };
  readLicensedHint().forEach((pluginId) => { void reportFor(pluginId); });

  const { data: activeRow } = await supabase
    .from('options').select('option_value').eq('option_name', 'rwp_active_plugins').maybeSingle();
  const registered = rwp.getPlugins();
  // Nothing saved yet: the free plugins run and the four sold ones stay off until somebody activates
  // them from Plugins with a key in place (`defaultActivePluginIds`). Reading a saved option as it is
  // keeps an administrator's choice exact - a site that has switched its shop on is not overruled here.
  const activeIds = activeRow
    ? readPluginIds(activeRow.option_value)
    : defaultActivePluginIds(registered.map((plugin) => plugin.id));

  // A sold plugin runs only while the host's own report says its key verifies: unlicensed is inactive,
  // here as on the Plugins screen and in `server/plugins.mjs`. Only a settled "no" switches one off -
  // a missing report (the API did not answer) and `status: 'unknown'` (the key store could not be read)
  // are not verdicts, and a published page must not lose its shop's renderer to a request that failed.
  // The stored state itself is corrected by the Plugins screen, which writes with the administrator's
  // own token; this boot only decides what to run.
  const refused = new Set<string>();
  const activeCommercial = registered
    .filter((plugin) => activeIds.includes(plugin.id) && isCommercialPlugin(plugin.id))
    .map((plugin) => plugin.id);
  writeLicensedHint(activeCommercial);
  await Promise.all(activeCommercial.map(async (pluginId) => {
    const report = await reportFor(pluginId);
    if (report?.required && !report.licensed && report.status !== 'unknown') refused.add(pluginId);
  }));

  registered.forEach((plugin) => {
    if (activeIds.includes(plugin.id) && !refused.has(plugin.id)) rwp.activatePlugin(plugin.id);
  });
};

/**
 * Boots the database check itself. `App()` used to ask `checkDatabase()`, which answered with a
 * boolean, and every `false` — a paused project, a rejected credential, a blocked request, a 5xx —
 * rendered the Setup Wizard as if the site had never been installed. `bootDatabase()` keeps those
 * apart, retries a failed read, drops a stored session the database is rejecting, and asks the
 * server before it will call a site new. See `src/lib/boot.ts`.
 */

interface PublicRouting {
  settings: SiteSettingsValue;
  homePageId: string;
  postsPageSlug: string;
  /** A posts page designed with the Page Builder shows its own layout instead of the theme's post index. */
  postsPageHasLayout: boolean;
}

const loadPublicRouting = async (supabase: Client): Promise<PublicRouting> => {
  const settings = await loadSettings();
  applySiteIcon(settings.site_icon);
  // Screens that are not page rows (login, register, plugin routes) never set a title, so
  // without this the tab kept index.html's placeholder. Pages and the admin replace it later;
  // a title the server already wrote is left alone.
  if (document.title === placeholderTitle) applyDocumentTitle(settings.site_title);
  let postsPageSlug = '';
  let postsPageHasLayout = false;
  if (settings.home_page_id && settings.posts_page_id) {
    const { data } = await supabase.from('pages').select('*').eq('id', settings.posts_page_id).maybeSingle();
    postsPageSlug = data?.slug || '';
    postsPageHasLayout = Boolean(data && rwp.getContentRenderer(data as import('./lib/types').Page));
  }
  return { settings, homePageId: settings.home_page_id, postsPageSlug, postsPageHasLayout };
};

const emptyRouting: PublicRouting ={ settings: defaultSettings, homePageId: '', postsPageSlug: '', postsPageHasLayout: false };

/**
 * The boot's stages as the boot screen names them. Each one is a real wait (see `boot()` and
 * `prepare()` below), so the status line says what the site is doing instead of one "Loading…" for the
 * whole of it, and the bar moves when a stage completes.
 */
type BootStage = 'connect' | 'prepare' | 'layout';

const bootStageScreen = (stage: BootStage, admin: boolean): { label: string; progress: number } => {
  if (stage === 'connect') return { label: 'Connecting to the site…', progress: 0.4 };
  if (stage === 'prepare') return { label: 'Loading plugins and settings…', progress: 0.62 };
  return { label: admin ? 'Opening the dashboard…' : 'Preparing the page…', progress: 0.84 };
};

function SimpleSection({ title, description }: { title: string; description: string }) {
  return (
    <section className={styles.overview} aria-labelledby="section-heading">
      <div className={styles.welcome}>
        <div>
          <h2 id="section-heading">{title}</h2>
          <p>{description}</p>
        </div>
      </div>
    </section>
  );
}

/**
 * The admin location lives in the URL (/admin?section=settings&tab=seo), so a reload or a
 * bookmark returns to the same screen. The public site's "Edit page" link adds &edit=12.
 * Plugin pages are addressable by id too, e.g. /admin?section=rwp-page-builder.
 */
const requestedLocation = () => {
  const params = new URLSearchParams(window.location.search);
  // ?shop= is the old Shop tab parameter.
  return { section: params.get('section') || 'dashboard', subsection: params.get('tab') || params.get('shop') || '' };
};

/** Only shown when Supabase itself failed; the real error is printed, so it is not mistaken for a paused project. */
function ConnectionError({ detail, onReconfigure }: { detail: string; onReconfigure: () => void }) {
  return (
    <div className={styles.loadingScreen} role="alert">
      <div className={styles.loginCard}>
        <h1>Supabase connection failed</h1>
        <p>The admin could not load your session from Supabase. The error was:</p>
        <p><code>{detail}</code></p>
        <p>If the project was deleted, paused or moved, reconfigure it. Otherwise reload the page, or sign in again.</p>
        <button type="button" onClick={() => { window.location.href = '/login?redirect=%2Fadmin'; }}>Sign in again</button>
        <button type="button" onClick={onReconfigure}>Reconfigure Supabase</button>
      </div>
    </div>
  );
}

/**
 * The screen an unreadable database gets instead of the Setup Wizard.
 *
 * The wizard is for a site with no database. Showing it here — which is what one boolean used to do
 * — asks for credentials that already exist, on a site that is merely busy, paused or locked out,
 * and because the wizard never re-checks, the browser stayed there for good. This screen names what
 * failed, offers the three things that can help (retry, drop the browser's stored session, or open
 * the wizard deliberately) and prints the driver's own words, so the failure can be diagnosed from
 * the screen and not only from a console.
 */
function DatabaseUnreachable({ detail, problem, configured, dbType, onRetry, onResetSession, onRunWizard }: {
  detail: string;
  problem: BootFailure['problem'];
  configured: boolean;
  dbType: string;
  onRetry: () => void;
  onResetSession: () => void;
  onRunWizard: () => void;
}) {
  const reloading = problem === 'reloading';
  // The database API rebuilds its schema cache by itself after a schema change, so this screen asks
  // again on its own instead of waiting for a click.
  useEffect(() => {
    if (!reloading) return undefined;
    const timer = window.setTimeout(onRetry, 15000);
    return () => window.clearTimeout(timer);
  }, [reloading, onRetry]);

  if (reloading) {
    return (
      <div className={styles.loadingScreen} role="status">
        <div className={styles.loginCard}>
          <h1>The database is refreshing</h1>
          <p>
            Your data is safe. The database&rsquo;s API is rebuilding its schema cache, which usually
            takes under a minute after a plugin or update changed the database. This page checks again
            by itself.
          </p>
          <p><code>{detail}</code></p>
          <button type="button" onClick={onRetry}>Check now</button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.loadingScreen} role="alert">
      <div className={styles.loginCard}>
        <h1>This site’s database could not be read</h1>
        {configured ? (
          <p>
            React-WP is set up for its <strong>{dbType}</strong> database, so this is a connection
            problem and not a fresh install: there is nothing to set up again here.
          </p>
        ) : (
          <p>
            The server reports an installed site, but this page carries no database configuration.
            It is a stale copy of the page — purge the host&rsquo;s HTML/CDN cache, or reload with the
            cache disabled.
          </p>
        )}
        <p><code>{detail}</code></p>
        <p>
          {problem === 'auth'
            ? 'The database refused the request as unauthenticated. A sign-in this browser still holds — from a project that was moved, restored or re-keyed — is the usual cause, and one was cleared automatically before this screen was drawn. Clearing the rest and reloading signs this browser out and lets it read as a plain visitor.'
            : 'A paused, deleted or unreachable database looks like this, as does a schema that is still migrating. Fix that on the host, then try again. The Setup Wizard cannot help: this site already has its configuration, and reinstalling over it would replace it.'}
        </p>
        <button type="button" onClick={onRetry}>Try the database again</button>
        <button type="button" className={styles.secondaryButton} onClick={onResetSession}>
          Clear this browser’s session and reload
        </button>
        <button type="button" className={styles.secondaryButton} onClick={onRunWizard}>
          Open the Setup Wizard anyway
        </button>
      </div>
    </div>
  );
}

function InstalledDashboard({ supabase, onReconfigure }: { supabase: Client; onReconfigure: () => void }) {
  const [session, setSession] = useState<Session | null>(null);
  const [requested, setRequested] = useState(requestedLocation);
  const [editingPage, setEditingPage] = useState<import('./lib/types').Page | null>(null);
  const [branding, setBranding] = useState<SiteBranding>(() => brandingFrom(defaultSettings));
  // Settings → Accounts → "View site opens". Loaded together with the branding below.
  const [viewSiteTarget, setViewSiteTarget] = useState<ViewSiteTarget>(defaultSettings.view_site_target);
  const [authLoading, setAuthLoading] = useState(true);
  const [connectionError, setConnectionError] = useState('');
  const [, refreshRegistry] = useState(0);
  const { role, loading: roleLoading } = useCurrentProfile(session?.user);
  const ready = Boolean(session) && !authLoading && !roleLoading;
  const status = useAdminStatus(role, ready ? session?.user.id : undefined);

  // Plugins can register or remove admin pages at any time (activation, HMR).
  useEffect(() => rwp.subscribe(() => refreshRegistry((value) => value + 1)), []);

  useEffect(() => {
    rwp.actions.do('rwp_admin_loaded');
    fireAdminHooks();
    registerShutdownHook();
    let mounted = true;
    supabase.auth.getSession()
      .then(async ({ data, error }) => {
        if (!mounted) return;
        if (error) {
          // A stored session Supabase no longer accepts (expired or revoked refresh token) is not
          // a connection problem: clear it locally and send the person to sign in again.
          if (/refresh token|jwt|session/i.test(error.message)) {
            await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
            if (mounted) {
              setSession(null);
              setAuthLoading(false);
            }
            return;
          }
          setConnectionError(`${error.name}: ${error.message}`);
        }
        setSession(data.session);
        setAuthLoading(false);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setConnectionError(describeDbError(error));
          setAuthLoading(false);
        }
      });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) setSession(nextSession);
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    const editId = new URLSearchParams(window.location.search).get('edit');
    if (!editId || !session) return;
    let mounted = true;
    void supabase.from('pages').select('*').eq('id', editId).maybeSingle().then(({ data }) => {
      if (mounted && data) setEditingPage(data as import('./lib/types').Page);
      // Clear the query string so a later reload does not reopen the editor.
      window.history.replaceState({}, '', '/admin');
    });
    return () => { mounted = false; };
  }, [session, supabase]);

  useEffect(() => {
    // The database was already reached before the admin rendered, so a failure here only costs
    // the site title and logo in the sidebar; it must not lock the whole admin behind an error.
    loadSettings()
      .then((settings) => {
        setBranding(brandingFrom(settings));
        setViewSiteTarget(settings.view_site_target);
      })
      .catch((error: unknown) => console.warn(`Site settings could not be loaded for the admin sidebar: ${describeDbError(error)}`));
  }, [supabase]);

  const navigation = ready ? buildAdminNavigation(role) : [];
  const { section, subsection } = resolveAdminLocation(navigation, requested.section, requested.subsection);
  const activeItem = navigation.find((item) => item.id === section);
  const activeSubLabel = activeItem?.submenu?.find((sub) => sub.id === subsection)?.label;
  const screenTitle = editingPage ? `Edit “${editingPage.title}”` : activeSubLabel && activeItem ? `${activeSubLabel} ‹ ${activeItem.label}` : activeItem?.label;

  useEffect(() => {
    if (!ready) return;
    applyDocumentTitle(branding.site_title, screenTitle);
  }, [branding.site_title, ready, screenTitle]);

  // Once the signed-in role is known; plugins use it for one-time setup such as default pages.
  useEffect(() => {
    if (!ready || !canAccessAdmin(role)) return;
    // Home (the front page), Sample Post, the account pages…, once per site (src/lib/defaultContent.ts).
    if (canManageSettings(role)) void installDefaultContent();
    // The database follows the release by itself: when the owner opens the admin, anything waiting is applied
    // (guarded, in one transaction, rolled back on failure). Never throws; the Updates screen reports the state.
    if (isPlatformOwner(role)) ensureSchemaUpdateOnce();
    rwp.actions.do('rwp_admin_ready', role);
  }, [ready, role]);

  if (connectionError) {
    return <ConnectionError detail={connectionError} onReconfigure={onReconfigure} />;
  }

  if (authLoading || roleLoading) {
    // The same screen the page booted on: the dashboard has not painted yet, so this continues it
    // rather than replacing a full-page indicator with a line of text.
    return <BootSplash label="Loading the dashboard…" progress={0.92} />;
  }

  if (!session) {
    window.location.href = '/login?redirect=%2Fadmin';
    return <div className={styles.loadingScreen} role="status">Redirecting to sign in…</div>;
  }

  if (!canAccessAdmin(role)) {
    return <PublicHome onReconfigure={onReconfigure} />;
  }

  const navigate = (nextSection: string, nextSubsection?: string) => {
    setRequested({ section: nextSection, subsection: nextSubsection || '' });
    setEditingPage(null);
    const resolved = resolveAdminLocation(navigation, nextSection, nextSubsection);
    const query = new URLSearchParams({ section: resolved.section });
    if (resolved.subsection) query.set('tab', resolved.subsection);
    window.history.replaceState({}, '', `/admin?${query.toString()}`);
    window.scrollTo(0, 0);
  };

  // Settings → Accounts decides where this goes; staying put means the sign-in screen for /admin.
  const logout = () => signOutAndRedirect();

  let content;
  const pluginPage = rwp.getAdminPages().find((page) => page.id === section);
  if (pluginPage) {
    // Visible in the navigation means the capability check has already passed.
    const PluginPage = pluginPage.component;
    content = <PluginPage subsection={subsection} navigate={navigate} />;
  } else if (section === 'dashboard') {
    content = (
      <Suspense fallback={<div className={styles.loadingScreenInline} role="status">Loading…</div>}>
        <Dashboard subsection={subsection} navigate={navigate} role={role} status={status} siteTitle={branding.site_title} />
      </Suspense>
    );
  } else if (section === 'content') {
    const backToList = () => navigate('content', 'all');
    content = editingPage ? (
      <PageEditor role={role} page={editingPage} onSaved={() => setEditingPage(null)} onCancel={() => setEditingPage(null)} />
    ) : subsection === 'new-post' || subsection === 'new-page' ? (
      // Keyed so switching between Add post and Add page starts a fresh editor.
      <PageEditor key={subsection} role={role} initialIsPost={subsection === 'new-post'} onSaved={backToList} onCancel={backToList} />
    ) : subsection === 'categories' ? (
      <CategoriesManager />
    ) : (
      <PagesList role={role} onCreate={(isPost) => navigate('content', isPost ? 'new-post' : 'new-page')} onEdit={setEditingPage} />
    );
  } else if (section === 'media') {
    content = <MediaLibrary />;
  } else if (section === 'users') {
    content = <UsersManager role={role} />;
  } else if (section === 'menus') {
    content = <MenusScreen tab={subsection} />;
  } else if (section === 'settings') {
    content = <SiteSettings tab={subsection} onBrandingChange={setBranding} navigate={navigate} />;
  } else if (section === 'appearance') {
    content = (
      <Suspense fallback={<div className={styles.loadingScreenInline} role="status">Loading…</div>}>
        <ThemeEditor />
      </Suspense>
    );
  } else if (section === 'plugins') {
    content = subsection === 'marketplace' ? <AdminPluginsMarketplace navigate={navigate} />
      : subsection === 'my-purchases' ? <MyPurchases />
      : <PluginsManager />;
  } else if (section === 'comments') {
    content = <CommentsManager />;
  } else if (section === 'profile') {
    content = <ProfileManager role={role} />;
  } else {
    content = <SimpleSection title="Not available" description="Your role does not have access to this section." />;
  }

  return (
    <Suspense fallback={<BootSplash />}>
    <AdminLayout
      navigation={navigation}
      activeSection={section}
      activeSubsection={editingPage ? '' : subsection}
      onNavigate={navigate}
      onLogout={() => void logout()}
      userEmail={session.user.email ?? undefined}
      branding={branding}
      role={role}
      dashboardBadge={status.badge}
      onViewSite={() => { window.location.href = '/'; }}
      viewPage={editingPage ? pageViewLink(editingPage) : undefined}
      viewSiteTarget={viewSiteTarget}
    >
      {/* Plugins add banners, notices or extra tools around any admin screen. */}
      <HookSlot name="admin_before_content" args={{ section, subsection, role }} />
      {/* Keyed so switching sections gives a fresh boundary — see AdminErrorBoundary's own note on
          why a children-reference check would not do this safely. */}
      <AdminErrorBoundary key={`${section}:${subsection}`}>{content}</AdminErrorBoundary>
      <HookSlot name="admin_after_content" args={{ section, subsection, role }} />
    </AdminLayout>
      </Suspense>
  );
}

export default function App() {
  const [supabase, setSupabase] = useState<Client | null>(null);
  const [routing, setRouting] = useState<PublicRouting>(emptyRouting);
  const [checkingDatabase, setCheckingDatabase] = useState(true);
  // A browser that remembers a good boot skips the connection check before painting (see boot()).
  const [bootStage, setBootStage] = useState<BootStage>(() => (readBootCache() ? 'prepare' : 'connect'));
  /** Set when the site is configured but its database cannot be read — never the wizard (see boot.ts). */
  const [bootFailure, setBootFailure] = useState<{ failure: BootFailure; configured: boolean; dbType: string } | null>(null);
  /** True only when the recovery screen's "open the wizard anyway" was used. */
  const [wizardRequested, setWizardRequested] = useState(false);
  /** True when the server reports a one-click site with an empty database (`src/server/firstRun.ts`). */
  const [firstRun, setFirstRun] = useState(false);
  /** Bumped by the recovery screen's "try again", which re-runs the boot below. */
  const [bootAttempt, setBootAttempt] = useState(0);
  const booted = useRef(false);
  const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin';

  const reconfigure = () => {
    localStorage.removeItem('supabase_url');
    localStorage.removeItem('supabase_key');
    window.location.reload();
  };

  /**
   * The answer the wizard's "already installed?" note shows: the server's, never a guess.
   *
   * A browser can be sitting on the wizard while the site is installed, because the read that
   * decides it failed rather than the database being empty. When the server confirms an install, the
   * one piece of local state that can make *every* read fail — a stored session the backend no
   * longer accepts (rotated keys, a moved or restored project) — is dropped and the page reloads
   * without it. That is the step a hard refresh cannot take.
   */
  const recheckInstalled = async (): Promise<boolean> => {
    if (await checkInstallOnServer() !== true) return false;
    const cleared = clearStoredSession();
    console.warn(cleared.length
      ? `React-WP: the server reports an installed site; cleared ${cleared.join(', ')} and reloading.`
      : 'React-WP: the server reports an installed site; reloading with no stored session to clear.');
    window.location.reload();
    return true;
  };

  /** The recovery screen's second action: drop every session credential this browser holds. */
  const resetStoredSession = () => {
    const cleared = clearStoredSession();
    console.warn(cleared.length
      ? `React-WP: cleared this browser's stored session (${cleared.join(', ')}).`
      : 'React-WP: this browser held no stored session to clear.');
    window.location.reload();
  };

  /**
   * The administrator's session policy (Settings → Security). Only a cookie that exists and has
   * run out signs anyone out: a missing cookie means this host has no server.mjs, or the person
   * signed in before the feature existed, and neither is a reason to end a valid session.
   */
  useEffect(() => startSessionGovernor(() => {
    void signOutAndRedirect();
  }), []);

  useEffect(() => {
    let mounted = true;
    setCheckingDatabase(true);
    setBootFailure(null);

    /**
     * Everything that has to be in place before the first render, once the database is known to
     * answer: which plugins run, the app settings, the locale, the capability grants and — on the
     * public site — the theme, the site templates and the routing.
     *
     * The independent reads go out together. Awaiting each one before starting the next is what made
     * a page load eight round trips deep; only the steps that genuinely need the previous answer
     * still queue, because the database strings need the locale and the theme, the templates and the
     * routing need the plugins that register their renderers.
     */
    const prepare = async (client: Client) => {
      const appSettings = loadAppSettings().catch(() => defaultAppSettings);
      await Promise.all([
        // A plugin that cannot initialise costs its own screens, not the whole site: without this
        // catch the failure left `supabase` null and rendered the Setup Wizard over a site that is
        // installed and readable.
        initializePlugins(client).catch((error: unknown) => {
          console.warn(`React-WP: plugins could not be initialised — ${describeDbError(error)}`);
        }),
        appSettings,
        // Also before the first render. The locale decides dir="rtl" on <html> and the body font, so
        // resolving it later would paint an RTL site left-to-right first.
        initI18n(isAdminRoute ? 'admin' : 'public').catch(() => undefined),
        // And the grants added under Settings → Roles: capability checks depend on them, for the role
        // and for the signed-in person.
        loadCapabilityGrants().catch(() => undefined),
      ]);
      // WordPress's boot order: plugins_loaded, after_setup_theme, init. It runs here, once the active
      // plugins have registered (their `register()` is what adds their hooks), because a plugin ported
      // from WordPress puts its setup in an init callback and an init that had already fired would
      // never reach it. Once only: a retried boot must not run every plugin's setup twice.
      if (!booted.current) {
        booted.current = true;
        fireBootHooks();
      }
      if (mounted) setBootStage('layout');
      // After the plugins, so their dictionaries and i18n filters are in place, and after the locale,
      // because these are the Settings → Translations strings for it. Text must not change from the
      // bundled wording to the edited one after the first paint — so it is awaited below, before the
      // first render, but no longer in front of the theme and routing reads, which do not need it.
      const translations = initDatabaseTranslations().catch(() => undefined);

      // Settings → Loading Screen: refresh this browser's copy for the next first paint. Not awaited.
      syncPreloader();
      const settings = await appSettings;
      const path = window.location.pathname;
      // A reset-password link whose address is missing from Supabase's Redirect URLs lands on the
      // Site URL instead; the session it carries still belongs on the new-password screen.
      if (arrivedFromRecoveryLink && path !== '/lost-password') {
        // The client has stored the session by now, so the new-password form finds it. No early
        // return: that would flash the Setup Wizard.
        window.location.replace('/lost-password');
      }
      client.auth.onAuthStateChange((event) => {
        // /auth/confirm moves on by itself, to the reset page chosen under Settings → Emails.
        if (event === 'PASSWORD_RECOVERY' && window.location.pathname !== '/lost-password' && window.location.pathname !== '/auth/confirm') window.location.href = '/lost-password';
      });
      // The dashboard sets its own title and icon once branding loads, so it does not read the public
      // routing first — that put two round trips in front of the admin for nothing.
      let publicRouting = emptyRouting;
      if (!isAdminRoute && !path.startsWith('/builder/')) {
        // The tracking tags wait for the visitor's yes when Settings → Cookies & Privacy says so
        // (server/seo.mjs then leaves them out of the HTML too). Not awaited: the banner's own read
        // of the settings must not hold up the first render.
        // Not in RWP Static Pages' snapshot frame: taking a snapshot is not a visit.
        if (!isStaticCapture()) void loadCookieConsentSettings().then((consent) => {
          whenConsented(consent.cookie_consent_enabled ? consent.cookie_consent_scripts_category : 'none', () => injectTrackingScripts(settings.seo));
        });
        // Loaded before the first render so the saved layout does not flash in after the default one.
        initThemePreview();
        // Three reads that do not need each other: the theme row, the site templates and the routing
        // options. Together, so a designed header or 404 never flashes in after the default either.
        [publicRouting] = await Promise.all([
          loadPublicRouting(client).catch(() => emptyRouting),
          loadTheme().then(applyThemeDocument),
          preloadSiteTemplates(),
        ]);
      }
      await translations;
      if (!mounted) return;
      setRouting(publicRouting);
      setSupabase(client);
      // WordPress's wp_loaded: everything is initialised and the first render is about to happen.
      fireLoadedHook();
    };

    /**
     * A boot that ends without a client is either an empty site or an unreadable one, and those are
     * different answers: only a *fresh* install may reach the wizard. Anything else is reported with
     * its reason, and logged so a browser stuck on the wrong screen can be diagnosed from its
     * console. The remembered verdict is dropped with it, so the next load checks before it paints
     * rather than flashing a page the recovery screen is about to replace.
     */
    const reportFailure = (result: BootResult) => {
      if (result.firstRun) {
        // A one-click site whose database is still empty: First-Run Setup, not the recovery screen.
        clearBootCache();
        setFirstRun(true);
        return;
      }
      console.warn(`React-WP: database check failed — ${result.failure?.message ?? 'no database client'}`);
      // A rebuilding schema cache is not a contradiction of what the browser remembers.
      if (result.failure?.problem !== 'reloading') clearBootCache();
      if (!result.freshInstall) {
        setBootFailure({
          failure: result.failure ?? { problem: 'connection', message: 'The database could not be read.' },
          configured: result.configured,
          dbType: result.dbType,
        });
      }
    };

    /**
     * The boot itself. A verdict this browser saved on a recent load (`src/lib/bootCache.ts`) lets the
     * page paint at once — the client is built from the page's own configuration, so there is nothing
     * to wait for — and puts the check behind the paint, where a contradiction still reaches the
     * recovery screen. Without one the check runs first, because only it can tell the Setup Wizard
     * apart from the recovery screen.
     */
    const boot = async () => {
      const remembered = readBootCache() ? tryGetClient() : null;

      if (!remembered) {
        setBootStage('connect');
        const result = await bootDatabase();
        if (!mounted) return;
        if (!result.client) {
          reportFailure(result);
          setCheckingDatabase(false);
          return;
        }
        if (result.clearedSession.length) {
          console.warn(`React-WP: recovered by clearing this browser's stored session (${result.clearedSession.join(', ')}).`);
        }
        writeBootCache();
        setBootStage('prepare');
        try {
          await prepare(result.client);
        } catch (error: unknown) {
          console.warn(`React-WP: the page could not be prepared — ${describeDbError(error)}`);
        } finally {
          if (mounted) setCheckingDatabase(false);
        }
        return;
      }

      // The re-check runs beside the work rather than in front of it.
      setBootStage('prepare');
      const verification = bootDatabase();
      try {
        await prepare(remembered);
      } catch (error: unknown) {
        console.warn(`React-WP: the page could not be prepared — ${describeDbError(error)}`);
      }
      if (mounted) setCheckingDatabase(false);
      const result = await verification;
      if (!mounted) return;
      if (!result.client && result.failure?.problem === 'reloading') {
        // The painted page was right and the API is only busy: leave it up, its own reads retry.
        console.warn(`React-WP: the database API is refreshing — ${result.failure.message}`);
        return;
      }
      if (!result.client) {
        // The remembered verdict was wrong after all: take the page down rather than let it render
        // reads this check could not make.
        setSupabase(null);
        reportFailure(result);
        return;
      }
      writeBootCache();
      if (result.clearedSession.length) {
        console.warn(`React-WP: recovered by clearing this browser's stored session (${result.clearedSession.join(', ')}).`);
        // The client the page is already using still holds the session that was just dropped, so
        // every authenticated read through it would fail. A reload is the same recovery the check
        // just performed, and the stored verdict makes it paint immediately.
        window.location.reload();
      }
    };

    void boot();
    return () => {
      mounted = false;
    };
  }, [bootAttempt]);

  // A failure that lands after the page painted still wins: the check contradicted the remembered
  // verdict, so the screens behind it would only render reads that cannot work. An unreadable
  // database is not an empty one — the wizard is only for a site that has none, and opening it over
  // a configured site is a decision the recovery screen asks for, not something a failed read may
  // do on its own.
  if (firstRun) {
    return <Suspense fallback={<BootSplash />}><FirstRunSetup /></Suspense>;
  }

  if (bootFailure && !wizardRequested) {
    return (
      <DatabaseUnreachable
        detail={bootFailure.failure.message}
        problem={bootFailure.failure.problem}
        configured={bootFailure.configured}
        dbType={bootFailure.dbType}
        onRetry={() => setBootAttempt((attempt) => attempt + 1)}
        onResetSession={resetStoredSession}
        onRunWizard={() => setWizardRequested(true)}
      />
    );
  }

  // index.html paints the same screen before the bundle runs, so this is a handover, not a flash.
  if (checkingDatabase) {
    const screen = bootStageScreen(bootStage, isAdminRoute);
    return <BootSplash label={screen.label} progress={screen.progress} />;
  }

  if (!supabase) {
    // The wizard resets the cached adapters, clears its scratch keys and hard-navigates to / itself.
    return <Suspense fallback={<BootSplash />}><SetupWizard onAlreadyInstalled={recheckInstalled} /></Suspense>;
  }

  if (isAdminRoute) {
    return <InstalledDashboard supabase={supabase} onReconfigure={reconfigure} />;
  }

  const pathname = window.location.pathname.replace(/^\/+|\/+$/g, '');

  // The links in the account emails the site sends itself (Settings → Emails) verify here, then move on.
  if (pathname === 'auth/confirm') {
    return <Suspense fallback={<BootSplash />}><AuthConfirm /></Suspense>;
  }

  // /login, /register, /lost-password, /profile and /dashboard show what Settings chose for them,
  // so every link on the site keeps working whichever page (or plugin screen) that is.
  const accountPage = accountPageByPath(pathname);
  if (accountPage) {
    const target = accountTarget(routing.settings, accountPage.key);
    if (target.kind === 'url') {
      // Keeps ?redirect= so the other screen can still send people back.
      const query = window.location.search;
      window.location.replace(query && !target.url.includes('?') ? `${target.url}${query}` : target.url);
      return <div className={styles.loadingScreen} role="status">Redirecting…</div>;
    }
    const builtin = <BuiltinAccountScreen page={accountPage.key} />;
    return target.kind === 'page'
      ? <PublicContent pageId={target.pageId} onReconfigure={reconfigure} fallback={builtin} />
      : builtin;
  }

  // Plugin routes are checked before page slugs, so a plugin owns its paths outright.
  const pluginRoute = pathname ? rwp.matchRoute(`/${pathname}`) : null;
  if (pluginRoute) {
    const RouteComponent = pluginRoute.route.component;
    const rendered = <RouteComponent params={pluginRoute.params} />;
    return pluginRoute.route.chrome === false ? rendered : <PublicChrome>{rendered}</PublicChrome>;
  }

  // Search forms send ?s= to the home page. When the home page is a page (not the post feed, which
  // filters itself), show the search results screen instead.
  const homeSearch = new URLSearchParams(window.location.search).get('s');
  if (!pathname && routing.homePageId && homeSearch !== null) {
    return <PublicArchive archive={{ kind: 'search', term: homeSearch }} />;
  }

  if (!pathname) {
    return routing.homePageId
      ? <PublicContent pageId={routing.homePageId} onReconfigure={reconfigure} />
      : <PublicHome onReconfigure={reconfigure} />;
  }

  // Search results and post archives (Page Builder → Templates designs them).
  const archive = archiveFromPath(`/${pathname}`, window.location.search);
  if (archive) return <PublicArchive archive={archive} />;

  const slug = pathname.replace(/^posts\//, '').replace(/^pages\//, '');
  if (routing.postsPageSlug && slug === routing.postsPageSlug && !routing.postsPageHasLayout) {
    return <PublicHome onReconfigure={reconfigure} />;
  }
  return <PublicContent slug={slug} onReconfigure={reconfigure} />;
}
