import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { settingInfoById } from '../../lib/settingsInfo';
import { settingsTabById } from '../../lib/settingsInfo/tabs';
import styles from './SettingInfo.module.css';

/** Renders text with `backticks` as <code>, so catalogue entries can show a value or a file name. */
function inline(text: string) {
  return text.split(/(`[^`]+`)/g).map((part, index) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 2
      ? <code key={index}>{part.slice(1, -1)}</code>
      : part);
}

/**
 * The ⓘ beside a setting. Hover or focus it to read what the setting does, how to set it and what to
 * watch out for; click (or tap) to keep the card open, Escape to close it. The text comes from the
 * settings catalogue by `id`, the same entries the Settings search looks through.
 */
export default function SettingInfo({ id }: { id: string }) {
  const entry = settingInfoById(id);
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  const button = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const cardId = useId();
  const leaving = useRef<number | undefined>(undefined);
  // A short delay lets the pointer cross the gap between the button and the card.
  const enter = () => { window.clearTimeout(leaving.current); setHover(true); };
  const leave = () => { window.clearTimeout(leaving.current); leaving.current = window.setTimeout(() => setHover(false), 150); };
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const open = hover || pinned;

  const place = useCallback(() => {
    const anchor = button.current?.getBoundingClientRect();
    const box = card.current?.getBoundingClientRect();
    if (!anchor || !box) return;
    const margin = 12;
    const left = Math.min(Math.max(margin, anchor.left + anchor.width / 2 - box.width / 2), window.innerWidth - box.width - margin);
    const below = anchor.bottom + 8;
    // Open upwards when there is no room below and more room above.
    const up = below + box.height > window.innerHeight - margin && anchor.top > window.innerHeight - anchor.bottom;
    const top = up ? Math.max(margin, anchor.top - box.height - 8) : below;
    setStyle({ left, top, visibility: 'visible' });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
    else setStyle({ visibility: 'hidden' });
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { setPinned(false); setHover(false); } };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!button.current?.contains(target) && !card.current?.contains(target)) setPinned(false);
    };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  if (!entry) return null;
  const tab = settingsTabById(entry.tab);

  const toggle = (event: MouseEvent) => {
    // The button sits inside <label>s: a click must not toggle the checkbox or focus the field.
    event.preventDefault();
    event.stopPropagation();
    setPinned((current) => !current);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`${styles.button} ${open ? styles.buttonOpen : ''}`}
        aria-label={`About “${entry.label}”`}
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        data-setting-id={id}
        onClick={toggle}
        onMouseEnter={enter}
        onMouseLeave={leave}
        onFocus={enter}
        onBlur={leave}
      >
        i
      </button>
      {open && createPortal(
        <div
          ref={card}
          id={cardId}
          role="tooltip"
          className={styles.card}
          style={style}
          onMouseEnter={enter}
          onMouseLeave={leave}
        >
          <p className={styles.title}>{entry.label}</p>
          <p className={styles.where}>Settings → {tab?.label || entry.tab} → {entry.group}</p>
          <p className={styles.summary}>{inline(entry.summary)}</p>
          {entry.steps && entry.steps.length > 0 && (
            <>
              <p className={styles.heading}>How to set it</p>
              <ol className={styles.list}>{entry.steps.map((step, index) => <li key={index}>{inline(step)}</li>)}</ol>
            </>
          )}
          {entry.tips && entry.tips.length > 0 && (
            <>
              <p className={styles.heading}>Good to know</p>
              <ul className={styles.list}>{entry.tips.map((tip, index) => <li key={index}>{inline(tip)}</li>)}</ul>
            </>
          )}
          {!pinned && <p className={styles.hint}>Click the i to keep this open.</p>}
        </div>,
        document.body,
      )}
    </>
  );
}

/** A setting's label text with its ⓘ beside it. Use it in place of the bare label text. */
export function SettingLabel({ id, children }: { id: string; children: ReactNode }) {
  return <span className={styles.label}>{children}<SettingInfo id={id} /></span>;
}
