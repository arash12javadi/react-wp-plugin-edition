import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  acceptAll, consentCategories, cookieSettingsHash, getConsentState, openCookiePreferences, rejectOptional, saveConsent, subscribeConsent,
  type ConsentCategory, type ConsentChoice, type CookieConsentSettings,
} from '../../lib/cookieConsent';
import { loadCookieConsentSettings } from '../../lib/cookieConsentSettings';
import './cookieConsent.css';

/** What the session cookie says about itself, read from the server so the numbers are the real ones. */
interface SessionFacts { hours: number; rememberDays: number }
let sessionFacts: Promise<SessionFacts | null> | null = null;
const loadSessionFacts = () => {
  sessionFacts ||= fetch('/api/security/config', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => (body && Number(body.session_max_age_hours) > 0
      ? { hours: Number(body.session_max_age_hours), rememberDays: Number(body.session_remember_me_days) }
      : null))
    .catch(() => null);
  return sessionFacts;
};

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
const lifetime = (days: number) => (days >= 30 ? `${plural(Math.round(days / 30), 'month')}` : plural(days, 'day'));

interface CookieRow { name: string; purpose: string; lasts: string }

/** What each group stores, in words a visitor can read. Only the groups this site offers are shown. */
const inventory = (
  settings: CookieConsentSettings, facts: SessionFacts | null,
): Record<ConsentCategory | 'necessary', { title: string; summary: string; rows: CookieRow[] }> => {
  const gated = settings.cookie_consent_scripts_category;
  const tags = (category: ConsentCategory): CookieRow[] => (gated === category
    ? [{ name: 'Site tags', purpose: 'Tracking tags the site owner has added (for example a tag manager). They load only after you allow this group, and set their own cookies.', lasts: 'Set by the tag' }]
    : []);
  return {
    necessary: {
      title: 'Necessary',
      summary: 'Needed for the site to work and for you to stay signed in. These are always on.',
      rows: [
        {
          name: 'rwp_session',
          purpose: 'Keeps you signed in. Scripts on the page cannot read it, and it holds only your account id, an expiry time and a signature — never your sign-in token. Only set after you sign in.',
          lasts: facts ? `${plural(facts.hours, 'hour')}, or ${lifetime(facts.rememberDays)} if you chose to stay signed in` : 'Until you sign out or it expires',
        },
        { name: 'Sign-in token', purpose: 'Kept in this browser’s storage by the sign-in service, only after you sign in.', lasts: 'Until you sign out' },
        { name: 'rwp_consent', purpose: 'Remembers the choice you make here.', lasts: lifetime(settings.cookie_consent_days) },
      ],
    },
    preferences: {
      title: 'Preferences',
      summary: 'Remember choices such as the language you picked, so you do not have to make them again.',
      rows: [{ name: 'rwp_locale', purpose: 'The language you chose.', lasts: 'Until you clear it' }, ...tags('preferences')],
    },
    analytics: {
      title: 'Statistics',
      summary: 'Help the owner see which pages are read, without knowing who you are.',
      rows: [
        { name: 'rwp_visitor', purpose: 'A random code, mixed with a value that changes every day, used to count a visit once. It cannot be traced to you.', lasts: 'Until you clear it' },
        ...tags('analytics'),
      ],
    },
    marketing: {
      title: 'Marketing',
      summary: 'Used by advertising and social tools the site owner has added, to show relevant content.',
      rows: tags('marketing').length ? tags('marketing') : [{ name: 'Added tools', purpose: 'This site sets no marketing cookies itself. Tools added later list theirs here once they are switched on.', lasts: '—' }],
    },
  };
};

export interface CookieNoticeProps {
  settings: CookieConsentSettings;
  /** What is allowed right now; the toggles start from it. */
  initial: ConsentChoice;
  /** Whether this is a first choice (cannot be dismissed) or a change of mind (can). */
  dismissible: boolean;
  onAcceptAll: () => void;
  onRejectOptional: () => void;
  onSave: (choice: ConsentChoice) => void;
  onClose?: () => void;
  /** Drawn inside its parent instead of fixed to the window: the settings preview. */
  contained?: boolean;
  /** Start with the group list open. */
  startOpen?: boolean;
}

const onAccent = (hex: string) => {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : '2563eb';
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#111827' : '#ffffff';
};

/** The dialog itself, with no knowledge of storage: the live page and the settings preview share it. */
export function CookieNotice({
  settings, initial, dismissible, onAcceptAll, onRejectOptional, onSave, onClose, contained = false, startOpen = false,
}: CookieNoticeProps) {
  const [details, setDetails] = useState(startOpen);
  const [draft, setDraft] = useState<ConsentChoice>(initial);
  const [facts, setFacts] = useState<SessionFacts | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const messageId = useId();
  const layout = settings.cookie_consent_layout;
  const offered = settings.cookie_consent_categories;

  useEffect(() => { setDraft(initial); }, [initial]);
  useEffect(() => {
    if (!details) return undefined;
    let live = true;
    void loadSessionFacts().then((value) => { if (live) setFacts(value); });
    return () => { live = false; };
  }, [details]);

  // The dialog takes focus when it opens as a modal or is reopened, so a keyboard user lands in it.
  useEffect(() => {
    if (contained) return;
    if (layout === 'modal' || dismissible) root.current?.focus();
  }, [contained, layout, dismissible]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape' && dismissible && onClose) {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || layout !== 'modal' || !root.current) return;
    const focusable = Array.from(root.current.querySelectorAll<HTMLElement>('button, a[href], input:not([disabled])'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  const inventoryByGroup = inventory(settings, facts);
  const style = {
    '--rwp-cc-accent': settings.cookie_consent_accent,
    '--rwp-cc-on-accent': onAccent(settings.cookie_consent_accent),
  } as CSSProperties;
  const classes = [
    'rwp-cookie', `rwp-cookie--${layout}`,
    layout !== 'modal' ? `rwp-cookie--${settings.cookie_consent_position}` : '',
    contained ? 'rwp-cookie--contained' : '',
  ].filter(Boolean).join(' ');

  const groups: Array<ConsentCategory | 'necessary'> = ['necessary', ...consentCategories.filter((name) => offered.includes(name))];

  const dialog = (
    <div
      ref={root} className={classes} style={style} data-theme={settings.cookie_consent_theme}
      role="dialog" aria-modal={layout === 'modal' && !contained ? true : undefined}
      aria-labelledby={titleId} aria-describedby={messageId} tabIndex={-1} onKeyDown={onKeyDown}
    >
      <div className="rwp-cookie__body">
        <h2 id={titleId} className="rwp-cookie__title">{settings.cookie_consent_title}</h2>
        <p id={messageId} className="rwp-cookie__message">
          {settings.cookie_consent_message}
          {settings.cookie_consent_policy_url && (
            <> <a className="rwp-cookie__link" href={settings.cookie_consent_policy_url}>{settings.cookie_consent_policy_label}</a></>
          )}
        </p>

        {details && (
          <div className="rwp-cookie__groups">
            {groups.map((name) => {
              const group = inventoryByGroup[name];
              const required = name === 'necessary';
              const switchId = `${titleId}-${name}`;
              return (
                <section key={name} className="rwp-cookie__group">
                  <div className="rwp-cookie__group-head">
                    <label htmlFor={switchId} className="rwp-cookie__group-title">{group.title}</label>
                    <input
                      id={switchId} type="checkbox" role="switch" className="rwp-cookie__switch"
                      checked={required || draft[name as ConsentCategory]} disabled={required}
                      onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.checked }))}
                    />
                  </div>
                  <p className="rwp-cookie__group-summary">{group.summary}</p>
                  <ul className="rwp-cookie__list">
                    {group.rows.map((row) => (
                      <li key={row.name}>
                        <strong>{row.name}</strong> — {row.purpose} <em>({row.lasts})</em>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}

        <div className="rwp-cookie__actions">
          {/* Accept and refuse are the same size and weight on purpose: refusing must be as easy as agreeing. */}
          <button type="button" className="rwp-cookie__button rwp-cookie__button--primary" onClick={onAcceptAll}>
            {settings.cookie_consent_accept_label}
          </button>
          <button type="button" className="rwp-cookie__button rwp-cookie__button--primary rwp-cookie__button--refuse" onClick={onRejectOptional}>
            {settings.cookie_consent_reject_label}
          </button>
          {offered.length > 0 && (details
            ? (
              <button type="button" className="rwp-cookie__button rwp-cookie__button--secondary" onClick={() => onSave(draft)}>
                {settings.cookie_consent_save_label}
              </button>
            )
            : (
              <button type="button" className="rwp-cookie__button rwp-cookie__button--secondary" aria-expanded={false} onClick={() => setDetails(true)}>
                {settings.cookie_consent_customize_label}
              </button>
            ))}
        </div>
        {dismissible && onClose && (
          <button type="button" className="rwp-cookie__close" aria-label="Close without changing anything" onClick={onClose}>×</button>
        )}
      </div>
    </div>
  );

  if (layout === 'modal') {
    return <div className={`rwp-cookie__backdrop${contained ? ' rwp-cookie__backdrop--contained' : ''}`}>{dialog}</div>;
  }
  return dialog;
}

const nothingAllowed: ConsentChoice = { preferences: false, analytics: false, marketing: false };

/** The way back to the choice for visitors without an account, when the floating button is off. */
export function CookieFooterLink() {
  const { settings, record, loaded } = useSyncExternalStore(subscribeConsent, getConsentState);
  if (!loaded || !settings.cookie_consent_enabled || settings.cookie_consent_reopen_button || !record) return null;
  return (
    <p className="rwp-cookie-link">
      <button type="button" onClick={openCookiePreferences}>Cookie settings</button>
    </p>
  );
}

/** Dashboard → Cookies: the same choices as the banner, on the page. */
export function CookieSettingsTab() {
  const { settings, record } = useSyncExternalStore(subscribeConsent, getConsentState);
  const [saved, setSaved] = useState(false);
  useEffect(() => { void loadCookieConsentSettings(); }, []);
  const finish = (action: Promise<unknown>) => { setSaved(false); void action.then(() => setSaved(true)); };
  return (
    <div className="rwp-cookie-inline">
      <CookieNotice
        settings={{ ...settings, cookie_consent_layout: 'box' }} initial={record?.choice ?? nothingAllowed}
        dismissible={false} contained startOpen
        onAcceptAll={() => finish(acceptAll())}
        onRejectOptional={() => finish(rejectOptional())}
        onSave={(choice) => finish(saveConsent(choice))}
      />
      <p role="status">{saved ? 'Your cookie choice is saved.' : ''}</p>
    </div>
  );
}

/**
 * The first-visit banner and the small button that reopens it (Settings → Cookies & Privacy).
 * Rendered once, by PublicLayout. Shows nothing while the settings are still being read, nothing
 * when the administrator has switched it off, and nothing once the visitor has chosen.
 */
export default function CookieBanner() {
  const store = useSyncExternalStore(subscribeConsent, getConsentState);
  const [reopened, setReopened] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const { settings, record, needsChoice, loaded } = store;

  useEffect(() => { void loadCookieConsentSettings(); }, []);

  const open = useCallback(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReopened(true);
  }, []);

  useEffect(() => {
    const onOpen = () => open();
    const onHash = () => { if (window.location.hash === cookieSettingsHash) open(); };
    window.addEventListener('rwp:consent-open', onOpen);
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => {
      window.removeEventListener('rwp:consent-open', onOpen);
      window.removeEventListener('hashchange', onHash);
    };
  }, [open]);

  const close = useCallback(() => {
    setReopened(false);
    if (window.location.hash === cookieSettingsHash) history.replaceState(null, '', window.location.pathname + window.location.search);
    returnFocus.current?.focus();
    returnFocus.current = null;
  }, []);

  if (!loaded || !settings.cookie_consent_enabled) return null;

  const current: ConsentChoice = record?.choice ?? nothingAllowed;
  const showNotice = needsChoice || reopened;

  const finish = (action: Promise<unknown>) => { void action.then(() => close()); };

  return (
    <>
      {showNotice && (
        <CookieNotice
          settings={settings} initial={current} dismissible={!needsChoice} onClose={close}
          startOpen={reopened}
          onAcceptAll={() => finish(acceptAll())}
          onRejectOptional={() => finish(rejectOptional())}
          onSave={(choice) => finish(saveConsent(choice))}
        />
      )}
      {!showNotice && record && settings.cookie_consent_reopen_button && (
        <button type="button" className="rwp-cookie-reopen" onClick={open}>Cookie settings</button>
      )}
    </>
  );
}
