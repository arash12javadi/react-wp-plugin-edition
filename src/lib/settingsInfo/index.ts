import type { SettingInfoEntry } from './types';
import { siteEntries } from './site';
import { accountEntries } from './accounts';
import { contentEntries } from './content';
import { securityEntries } from './security';
import { messageEntries } from './system';
import { platformEntries } from './integrations';

export { settingsTabs, settingsTabById } from './tabs';
export type { SettingInfoEntry, SettingsTabInfo } from './types';

/** Every setting the Settings search and the ⓘ tooltips know about. */
export const settingsCatalog: SettingInfoEntry[] = [
  ...siteEntries,
  ...accountEntries,
  ...messageEntries,
  ...contentEntries,
  ...securityEntries,
  ...platformEntries,
];

const byId = new Map(settingsCatalog.map((entry) => [entry.id, entry]));

export const settingInfoById = (id: string): SettingInfoEntry | undefined => byId.get(id);
