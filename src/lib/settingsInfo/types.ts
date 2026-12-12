/**
 * One admin setting, as the Settings search and the ⓘ tooltips know it. The text is written for site
 * owners and clients, not developers: what the setting does, how to set it, what to watch out for.
 */
export interface SettingInfoEntry {
  /** Stable id, `<tab>.<name>`. Used by <SettingInfo id>, by search results and by the tests. */
  id: string;
  /** The Settings submenu id the setting lives on (see adminNavigation.ts). */
  tab: string;
  /** The fieldset heading it sits under on that screen. */
  group: string;
  /** The label shown next to the control. */
  label: string;
  /** One or two sentences: what it does and why you would change it. */
  summary: string;
  /** How to set it, in order. Shown as a numbered list. */
  steps?: string[];
  /** Tutorials, examples, warnings and limits. Shown as a bullet list. */
  tips?: string[];
  /** Other words a person might type: synonyms, product names, old names. Searched, never shown. */
  keywords?: string[];
}

export interface SettingsTabInfo {
  id: string;
  label: string;
  description: string;
}

/** Shorthand used by the catalogue files: shared tab and group, per-entry details. */
export type SettingDraft = Omit<SettingInfoEntry, 'tab' | 'group'>;

export const group = (tab: string, name: string, drafts: SettingDraft[]): SettingInfoEntry[] =>
  drafts.map((draft) => ({ ...draft, tab, group: name }));
