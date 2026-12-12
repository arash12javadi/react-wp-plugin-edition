import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { settingsCatalog, settingsTabs } from '../../lib/settingsInfo';
import { highlightParts, searchSettings } from '../../lib/settingsInfo/search';
import styles from './SettingsSearch.module.css';

type Choice = { kind: 'setting'; tab: string; id: string } | { kind: 'tab'; tab: string };

function Marked({ text, terms }: { text: string; terms: ReturnType<typeof searchSettings>['terms'] }) {
  return <>{highlightParts(text, terms).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : part.text))}</>;
}

const snippet = (text: string) => (text.length > 150 ? `${text.slice(0, 147).trimEnd()}…` : text);

/**
 * The search box at the top of every Settings screen. It looks through the name, the explanation and the
 * how-to text of every setting (src/lib/settingsInfo) and opens the screen the setting lives on.
 */
export default function SettingsSearch({ onOpen }: { onOpen: (tab: string, settingId?: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  const results = useMemo(
    () => searchSettings(query, { tabs: settingsTabs, entries: settingsCatalog }),
    [query],
  );
  const choices: Choice[] = [
    ...results.settings.map((hit): Choice => ({ kind: 'setting', tab: hit.entry.tab, id: hit.entry.id })),
    ...results.tabs.map((hit): Choice => ({ kind: 'tab', tab: hit.tab.id })),
  ];
  const showPanel = open && query.trim().length > 0;

  const choose = (choice: Choice | undefined) => {
    if (!choice) return;
    setOpen(false);
    setQuery('');
    onOpen(choice.tab, choice.kind === 'setting' ? choice.id : undefined);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(choices.length - 1, current + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === 'Enter') {
      if (showPanel && choices.length) { event.preventDefault(); choose(choices[active] || choices[0]); }
    } else if (event.key === 'Escape') {
      if (query) setQuery('');
      setOpen(false);
    }
  };

  const optionId = (index: number) => `${listId}-${index}`;

  return (
    <div className={styles.wrap} role="search">
      <div className={styles.field}>
        <span className={styles.glass} aria-hidden="true">🔎</span>
        <input
          ref={input}
          className={styles.input}
          type="search"
          role="combobox"
          aria-label="Search all settings"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && choices.length ? optionId(active) : undefined}
          placeholder="Search settings, e.g. “password reset email”, “speed up my site”, “logo”…"
          autoComplete="off"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
        />
        {query && <button type="button" className={styles.clear} onClick={() => { setQuery(''); input.current?.focus(); }}>Clear</button>}
      </div>

      {showPanel && (
        <ul id={listId} className={styles.panel} role="listbox" aria-label="Matching settings">
          {choices.length === 0 && (
            <li className={styles.empty} role="presentation">
              No setting matches “{query.trim()}”. Try fewer or simpler words, such as “email”, “cache”, “logo” or “language”.
            </li>
          )}
          {results.settings.length > 0 && <li className={styles.group} role="presentation">Settings</li>}
          {results.settings.map((hit, index) => (
            <li key={hit.entry.id} role="presentation">
              <button
                type="button"
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className={`${styles.option} ${index === active ? styles.optionActive : ''}`}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(choices[index])}
              >
                <span className={styles.name}><Marked text={hit.entry.label} terms={results.terms} /></span>
                <span className={styles.path}>Settings → {hit.tab.label} → {hit.entry.group}</span>
                <span className={styles.snippet}><Marked text={snippet(hit.entry.summary.replace(/`/g, ''))} terms={results.terms} /></span>
              </button>
            </li>
          ))}
          {results.tabs.length > 0 && <li className={styles.group} role="presentation">Screens</li>}
          {results.tabs.map((hit, offset) => {
            const index = results.settings.length + offset;
            return (
              <li key={hit.tab.id} role="presentation">
                <button
                  type="button"
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className={`${styles.option} ${index === active ? styles.optionActive : ''}`}
                  onMouseEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(choices[index])}
                >
                  <span className={styles.name}>Settings → <Marked text={hit.tab.label} terms={results.terms} /></span>
                  <span className={styles.snippet}><Marked text={snippet(hit.tab.description)} terms={results.terms} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.hint}>Finds a setting by its name or by what it does. Hover or tap the <strong>i</strong> beside any setting for how to use it.</p>
    </div>
  );
}
