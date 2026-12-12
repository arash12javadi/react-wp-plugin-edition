import { useEffect, useState } from 'react';
import SiteSettingsPanel from './settings/SiteSettingsPanel';
import AccountsPanel from './settings/AccountsPanel';
import FloatingLoginPanel from './settings/FloatingLoginPanel';
import CookiePanel from './settings/CookiePanel';
import RolesPanel from './settings/RolesPanel';
import TranslationsPanel from './settings/TranslationsPanel';
import BackupPanel from './settings/BackupPanel';
import EmailsPanel from './settings/EmailsPanel';
import PreloaderPanel from './settings/PreloaderPanel';
import ResetSitePanel from './settings/ResetSitePanel';
import IntegrationsHub from './settings/IntegrationsHub';
import SecurityPanel, { isSecurityTab } from './settings/SecurityPanel';
import AppSettings, { isAppSettingsTab } from './AppSettings';
import type { SiteBranding } from '../lib/settings';
import { settingInfoById } from '../lib/settingsInfo';
import { settingsTabById } from '../lib/settingsInfo/tabs';
import SettingsSearch from './settings/SettingsSearch';
import infoStyles from './settings/SettingInfo.module.css';
import styles from './SiteSettings.module.css';

/**
 * The setting a search result asked for. Switching screens re-creates this component, so the request lives
 * outside it and is picked up by whichever instance draws the target screen.
 */
let pendingReveal: { id: string; at: number } | null = null;

/**
 * After a search result is opened: wait for the screen to draw the setting's ⓘ button, scroll to it and
 * flash the field. Panels load their data first, so the button can take a moment to appear.
 */
function useRevealSetting(tab: string, tick: number) {
  useEffect(() => {
    const request = pendingReveal;
    if (!request || Date.now() - request.at > 10_000) return undefined;
    // Cleared only once revealed: an instance that unmounts while the screen loads hands the job on.
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const entry = settingInfoById(request.id);
      const button = document.querySelector<HTMLElement>(`[data-setting-id="${request.id}"]`);
      const legend = entry
        ? Array.from(document.querySelectorAll('legend')).find((item) => item.textContent?.replace(/\s*i$/, '').trim() === entry.group)
        : undefined;
      const target = button?.closest<HTMLElement>('label, fieldset, details') || legend?.closest('fieldset') || null;
      if (target || tries > 50) {
        window.clearInterval(timer);
        if (pendingReveal === request) pendingReveal = null;
        if (!target) return;
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.add(infoStyles.found);
        window.setTimeout(() => target.classList.remove(infoStyles.found), 2600);
        target.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [tab, tick]);
}

/** Settings, with its sections chosen from the admin sidebar's submenu. */
export default function SiteSettings({ tab, onBrandingChange, navigate }: {
  tab: string;
  onBrandingChange?: (branding: SiteBranding) => void;
  navigate?: (section: string, subsection?: string) => void;
}) {
  const info = settingsTabById(tab) || settingsTabById('site')!;
  const heading = info.label;
  const description = info.description;
  const [tick, setTick] = useState(0);
  useRevealSetting(tab, tick);

  const openFromSearch = (nextTab: string, settingId?: string) => {
    if (settingId) pendingReveal = { id: settingId, at: Date.now() };
    if (nextTab !== tab) navigate?.('settings', nextTab);
    else if (settingId) setTick((value) => value + 1);
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section className={styles.container} aria-labelledby="settings-heading">
      <SettingsSearch onOpen={openFromSearch} />
      <div className={styles.pageIntro}>
        <h2 id="settings-heading">{heading}</h2>
        <p>{description}</p>
      </div>

      {tab === 'accounts' ? <AccountsPanel />
        : tab === 'emails' ? <EmailsPanel />
        : tab === 'loading-screen' ? <PreloaderPanel />
        : tab === 'floating-login' ? <FloatingLoginPanel />
        : tab === 'cookies' ? <CookiePanel />
        : tab === 'roles' ? <RolesPanel />
        : tab === 'translations' ? <TranslationsPanel />
        : tab === 'backup' ? <BackupPanel />
          : tab === 'integrations' ? <IntegrationsHub />
          : tab === 'advanced' ? <ResetSitePanel />
            : isSecurityTab(tab) ? <SecurityPanel tab={tab} />
            // One AppSettings instance for its sections, so unsaved changes survive switching between them.
            : isAppSettingsTab(tab) ? <AppSettings tab={tab} />
              : <SiteSettingsPanel onBrandingChange={onBrandingChange} />}
    </section>
  );
}
