import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { User } from '../../lib/db';
import { client } from '../../lib/db';
import { fetchProfile, type Profile } from '../../lib/profiles';
import { canAccessAdmin, getUserRole, roleLabels, type UserRole } from '../../lib/roles';
import { defaultSettings, loadSettings, type SiteSettings } from '../../lib/settings';
import { loginHref, signOutAndRedirect } from '../../lib/account';
import { HookSlot, useApplyFilters } from '../../core/HookSlot';
import { useAppSettings } from '../../lib/appSettings';
import { getConsentState, subscribeConsent } from '../../lib/cookieConsent';
import { CookieSettingsTab } from '../cookieConsent/CookieBanner';
import ProfileManager from '../ProfileManager';
import SavedCollections from '../engagement/SavedCollections';
import FollowingFeed from '../engagement/FollowingFeed';
import DashboardCard from './DashboardCard';
import authStyles from '../AuthPage.module.css';
import styles from './UserAccount.module.css';

interface Viewer {
  user: User;
  profile: Profile | null;
  role: UserRole;
}

/** Loads the signed-in person, or asks a visitor to sign in first. */
function SignedIn({ children, what }: { children: (viewer: Viewer, settings: SiteSettings) => ReactNode; what: string }) {
  const [state, setState] = useState<{ viewer: Viewer | null; settings: SiteSettings; ready: boolean }>({
    viewer: null, settings: defaultSettings, ready: false,
  });

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [settings, { data }] = await Promise.all([
        loadSettings().catch(() => defaultSettings),
        client.auth.getSession(),
      ]);
      const user = data.session?.user;
      const profile = user ? await fetchProfile(user.id).catch(() => null) : null;
      if (!mounted) return;
      setState({
        viewer: user ? { user, profile, role: profile ? profile.role : getUserRole(user) } : null,
        settings,
        ready: true,
      });
    })();
    return () => { mounted = false; };
  }, []);

  if (!state.ready) return <p className={authStyles.muted}>Loading…</p>;
  if (!state.viewer) {
    return (
      <div className={`${authStyles.card} ${authStyles.inline} rwp-account-signin`}>
        <h2>Please sign in</h2>
        <p className={authStyles.subtitle}>Sign in to see {what}.</p>
        <a className={authStyles.primary} href={loginHref()}>Sign in</a>
        {state.settings.users_can_register && (
          <p className={authStyles.switch}>No account yet? <a href={`/register?redirect=${encodeURIComponent(window.location.pathname)}`}>Create one</a></p>
        )}
      </div>
    );
  }
  return <>{children(state.viewer, state.settings)}</>;
}

/** [rwp_user_profile]: the signed-in person's own profile form. */
export function UserProfile() {
  return (
    <SignedIn what="your profile">
      {(viewer) => <div className={authStyles.panel}><ProfileManager role={viewer.role} embedded /></div>}
    </SignedIn>
  );
}

/**
 * [rwp_user_dashboard]: what signed-in visitors land on. Plugins add cards with the
 * `user_dashboard` slot, e.g. `addSlotContent('user_dashboard', 'orders', ({ userId }) => …)`.
 */
export function UserDashboard({ title }: { title?: string }) {
  return (
    <SignedIn what="your dashboard">
      {(viewer, settings) => <DashboardView viewer={viewer} settings={settings} title={title} />}
    </SignedIn>
  );
}

/** A tab a plugin adds to the dashboard through the `user_dashboard_tabs` filter. */
export interface DashboardTabContribution {
  id: string;
  label: string;
  render: (args: { userId: string; role: UserRole }) => ReactNode;
}

type DashboardTab = string;

// Unknown ids fall back to Overview below, once the plugin tabs are known.
const readTab = (): DashboardTab => new URLSearchParams(window.location.search).get('tab') || 'overview';

const noTabs: DashboardTabContribution[] = [];

function DashboardView({ viewer, settings, title }: { viewer: Viewer; settings: SiteSettings; title?: string }) {
  const { user, profile, role } = viewer;
  const name = profile?.display_name || user.email || 'there';
  const slotArgs = useMemo(() => ({ userId: user.id, role }), [role, user.id]);
  const { settings: appSettings } = useAppSettings();
  const showSaved = appSettings.engagement.show_save_global;
  const showFollowing = appSettings.engagement.show_follow_global;
  const consent = useSyncExternalStore(subscribeConsent, getConsentState);
  const showCookies = consent.loaded && consent.settings.cookie_consent_enabled;
  const pluginTabs = useApplyFilters<DashboardTabContribution[]>('user_dashboard_tabs', noTabs);
  const [tab, setTab] = useState<DashboardTab>(readTab);
  const pluginTab = pluginTabs.find((entry) => entry.id === tab);
  const activeTab = pluginTab ? tab
    : tab === 'profile' ? 'profile'
    : tab === 'saved' && showSaved ? 'saved'
      : tab === 'following' && showFollowing ? 'following'
        : tab === 'cookies' && showCookies ? 'cookies'
          : 'overview';

  // In the address bar, so "My saved collections" can be linked to (/dashboard?tab=saved).
  const choose = (next: DashboardTab) => {
    setTab(next);
    const params = new URLSearchParams(window.location.search);
    if (next === 'overview') params.delete('tab'); else params.set('tab', next);
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  };
  const tabs: Array<[DashboardTab, string]> = [
    ['overview', 'Overview'],
    ['profile', 'Profile'],
    ...pluginTabs.map((entry) => [entry.id, entry.label] as [DashboardTab, string]),
    ...(showSaved ? [['saved', 'My saved collections'] as [DashboardTab, string]] : []),
    ...(showFollowing ? [['following', 'Following'] as [DashboardTab, string]] : []),
    ...(showCookies ? [['cookies', 'Cookies'] as [DashboardTab, string]] : []),
  ];

  return (
    <section className={`${styles.dashboard} rwp-user-dashboard`} aria-labelledby="rwp-dashboard-heading">
      <header className={styles.header}>
        {profile?.avatar_url
          ? <img className={styles.avatar} src={profile.avatar_url} alt="" />
          : <span className={styles.avatarFallback} aria-hidden="true">{name.charAt(0).toUpperCase()}</span>}
        <div>
          <h2 id="rwp-dashboard-heading">{title || `Hello, ${name}`}</h2>
          <p>
            {user.email} · {roleLabels[role]}
            {profile && <> · Member since {new Date(profile.created_at).toLocaleDateString()}</>}
          </p>
        </div>
      </header>

      <div className="rwp-user-dashboard-tabs" role="tablist" aria-label="Dashboard sections">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`rwp-dashboard-tab-${id}`} aria-selected={activeTab === id}
            aria-controls="rwp-dashboard-panel" className="rwp-user-dashboard-tab" onClick={() => choose(id)}>
            {label}
          </button>
        ))}
      </div>

      <div id="rwp-dashboard-panel" role="tabpanel" aria-labelledby={`rwp-dashboard-tab-${activeTab}`}>
        {pluginTab ? pluginTab.render(slotArgs)
          : activeTab === 'profile' ? <ProfileManager role={role} embedded />
          : activeTab === 'saved' ? <SavedCollections />
          : activeTab === 'following' ? <FollowingFeed />
          : activeTab === 'cookies' ? <CookieSettingsTab />
            : (
              <div className={`${styles.cards} rwp-user-dashboard-cards`}>
                <button type="button" className={`${styles.card} rwp-user-dashboard-card`} onClick={() => choose('profile')}>
                  <strong>Profile</strong>
                  <span>Change your name, avatar, email or password.</span>
                </button>
                {canAccessAdmin(role) && <DashboardCard href="/admin" title="Admin dashboard" text="Write and manage content." />}
                <HookSlot name="user_dashboard" args={slotArgs} />
                <button type="button" className={styles.card} onClick={() => void signOutAndRedirect(settings)}>
                  <strong>Log out</strong>
                  <span>Sign out of this site on this device.</span>
                </button>
              </div>
            )}
      </div>
    </section>
  );
}
