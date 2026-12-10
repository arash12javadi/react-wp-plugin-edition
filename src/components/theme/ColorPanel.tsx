import { useEffect, useState, type Dispatch } from 'react';
import type { ThemeColors } from '../../lib/theme';
import { normalizeThemeColors, themeColorFields, themeColorPresets, themeColorWarnings } from '../../lib/themeColors.js';
import type { EditorAction } from './themeEditorState';
import styles from './ThemeEditor.module.css';

function ColorField({ id, label, sample, value, dispatch }: {
  id: string; label: string; sample: string; value: string; dispatch: Dispatch<EditorAction>;
}) {
  const [text, setText] = useState(value);
  // Undo, redo and reset change the value from outside.
  useEffect(() => setText(value), [value]);
  const set = (next: string) => dispatch({ type: 'setColor', id, value: next });

  const commitText = () => {
    const typed = text.trim();
    const colour = normalizeThemeColors({ [id]: typed })[id] || '';
    if (!typed || colour) set(colour);
    setText(!typed || colour ? colour : value);
  };

  return (
    <div className={styles.colorField}>
      <label htmlFor={`theme-color-${id}`}>{label}</label>
      <span className={styles.colorRow}>
        <input type="color" value={value || sample} aria-label={`${label} picker`} onChange={(event) => set(event.target.value)} />
        <input id={`theme-color-${id}`} type="text" value={text} placeholder="Theme default" maxLength={7}
          onChange={(event) => setText(event.target.value)} onBlur={commitText}
          onKeyDown={(event) => { if (event.key === 'Enter') commitText(); }} />
        <button type="button" className={styles.smallButton} disabled={!value} onClick={() => set('')} aria-label={`Use the default for ${label}`}>
          Default
        </button>
      </span>
    </div>
  );
}

const swatches = ['background', 'header-bg', 'primary', 'button-bg', 'heading'];

function Presets({ colors, dispatch }: { colors: ThemeColors; dispatch: Dispatch<EditorAction> }) {
  const current = themeColorFields.map((field) => colors[field.id] || '').join();
  return (
    <fieldset className={styles.colorGroup}>
      <legend>Ready-made sets</legend>
      <div className={styles.presetList}>
        {themeColorPresets.map((preset) => {
          const set: ThemeColors = preset.colors;
          const selected = themeColorFields.map((field) => set[field.id] || '').join() === current;
          return (
            <button key={preset.id} type="button" aria-pressed={selected} className={selected ? styles.presetActive : styles.preset}
              onClick={() => dispatch({ type: 'setColors', colors: set })}>
              <span className={styles.swatches} aria-hidden="true">
                {swatches.map((id) => (
                  <span key={id} style={{ background: set[id] || themeColorFields.find((field) => field.id === id)!.sample }} />
                ))}
              </span>
              {preset.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Appearance → Theme Editor → Colors. */
export default function ColorPanel({ colors, dispatch }: { colors: ThemeColors; dispatch: Dispatch<EditorAction> }) {
  const groups = [...new Set(themeColorFields.map((field) => field.group))];
  const warnings = themeColorWarnings(colors);

  return (
    <div>
      <p className={styles.help}>
        Colors for your public site. Pick a ready-made set, then change any color you like. Leave a color empty to keep the theme default. Use hex values such as #1d4ed8.
        Page Builder designs, shop screens and the cookie banner keep their own colors.
      </p>
      {warnings.length > 0 && (
        <ul className={styles.colorWarnings} role="status">
          {warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      )}
      <Presets colors={colors} dispatch={dispatch} />
      <div className={styles.colorGroups}>
        {groups.map((group) => (
          <fieldset key={group} className={styles.colorGroup}>
            <legend>{group}</legend>
            {themeColorFields.filter((field) => field.group === group).map((field) => (
              <ColorField key={field.id} id={field.id} label={field.label} sample={field.sample}
                value={colors[field.id] || ''} dispatch={dispatch} />
            ))}
          </fieldset>
        ))}
      </div>
    </div>
  );
}
