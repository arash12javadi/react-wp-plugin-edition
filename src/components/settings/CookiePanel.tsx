import { useEffect, useState, type FormEvent } from 'react';
import settingsStyles from '../SiteSettings.module.css';
import SettingInfo, { SettingLabel } from './SettingInfo';
import { CookieNotice } from '../cookieConsent/CookieBanner';
import {
  accentProblem, categoryLabels, consentCategories, defaultCookieConsentSettings, layoutLabels, modeLabels, policyUrlProblem,
  positionLabels, scriptsCategoryLabels, textLimits, themeLabels, cookieSettingsHash,
  type ConsentCategory, type ConsentLayout, type ConsentMode, type ConsentPosition, type ConsentScriptsCategory, type ConsentTheme,
  type CookieConsentSettings,
} from '../../lib/cookieConsent';
import { reloadCookieConsentSettings, saveCookieConsentSettings } from '../../lib/cookieConsentSettings';
import { purgePageCacheQuietly, refreshServerSecurity } from '../../lib/security';
import styles from './CookiePanel.module.css';

const toastDuration = 5000;
const noChoice = { preferences: false, analytics: false, marketing: false };
const nothing = () => undefined;

/** The notice as visitors will see it, drawn from the unsaved form. Nothing here is stored. */
function LivePreview({ settings }: { settings: CookieConsentSettings }) {
  const [details, setDetails] = useState(false);
  return (
    <div className={styles.preview}>
      <div className={styles.previewFrame} aria-label="Live preview">
        <div className={styles.previewChrome} aria-hidden="true"><span /><span /><span /></div>
        <div className={styles.previewLines} aria-hidden="true"><i /><i /><i /><i /></div>
        {settings.cookie_consent_enabled
          ? (
            <CookieNotice
              key={`${settings.cookie_consent_layout}-${details}`}
              settings={settings} initial={noChoice} dismissible={false} contained startOpen={details}
              onAcceptAll={nothing} onRejectOptional={nothing} onSave={nothing}
            />
          )
          : <p className={styles.previewOff}>Switched off: visitors see no banner, and everything optional runs.</p>}
      </div>
      <label className={settingsStyles.checkboxRow}>
        <input type="checkbox" checked={details} onChange={(event) => setDetails(event.target.checked)} />
        Show the list of cookie groups
      </label>
      <p className={settingsStyles.help}>The buttons do nothing here. Nothing is stored and no visitor is affected until you save.</p>
    </div>
  );
}

/** Settings → Cookies & Privacy: the first-visit banner, what it asks, and how long the answer is kept. */
export default function CookiePanel() {
  const [form, setForm] = useState<CookieConsentSettings | null>(null);
  const [saved, setSaved] = useState<CookieConsentSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    let live = true;
    void reloadCookieConsentSettings().then((loaded) => {
      if (!live) return;
      setForm(loaded);
      setSaved(loaded);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), toastDuration);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!form || !saved) return <p className={settingsStyles.loading} role="status">Loading cookie settings…</p>;

  const set = <K extends keyof CookieConsentSettings>(key: K, value: CookieConsentSettings[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  const toggleCategory = (name: ConsentCategory, on: boolean) => {
    const next = consentCategories.filter((candidate) => (candidate === name ? on : form.cookie_consent_categories.includes(candidate)));
    set('cookie_consent_categories', next);
    // A tag group that is no longer offered cannot wait for a yes nobody can give.
    if (!on && form.cookie_consent_scripts_category === name) set('cookie_consent_scripts_category', 'none');
  };

  const accentError = accentProblem(form.cookie_consent_accent);
  const policyError = policyUrlProblem(form.cookie_consent_policy_url);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const askAgainPending = form.cookie_consent_version !== saved.cookie_consent_version;
  const offers = (name: ConsentScriptsCategory) => name === 'none' || form.cookie_consent_categories.includes(name);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setToast('');
    try {
      const clean = await saveCookieConsentSettings(form);
      setForm(clean);
      setSaved(clean);
      // The server reads four of these and the page cache holds HTML written under the old ones.
      // Best effort: a static host has neither, and the timer picks the change up regardless.
      await refreshServerSecurity().catch(() => undefined);
      await purgePageCacheQuietly();
      setToast('Cookie settings saved. Visitors see them on their next page load.');
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.layout}>
      <form className={`${settingsStyles.form} ${styles.form}`} onSubmit={(event) => void submit(event)}>
        {error && <div className={settingsStyles.error} role="alert"><span>{error}</span></div>}

        <fieldset className={settingsStyles.fieldset}>
          <legend>Banner</legend>
          <label className={settingsStyles.checkboxRow}>
            <input type="checkbox" checked={form.cookie_consent_enabled}
              onChange={(event) => set('cookie_consent_enabled', event.target.checked)} />
            <SettingLabel id="cookies.enabled">Ask visitors about cookies on their first visit</SettingLabel>
          </label>
          <span className={settingsStyles.help}>
            Off means everything optional runs for everyone and no banner is shown. Whether that is allowed depends on where your
            visitors are; this screen is a tool, not legal advice.
          </span>
          <label>
            <SettingLabel id="cookies.mode">Approach</SettingLabel>
            <select value={form.cookie_consent_mode} onChange={(event) => set('cookie_consent_mode', event.target.value as ConsentMode)}>
              {Object.entries(modeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className={styles.twoColumns}>
            <label>
              <SettingLabel id="cookies.layout">Shape</SettingLabel>
              <select value={form.cookie_consent_layout} onChange={(event) => set('cookie_consent_layout', event.target.value as ConsentLayout)}>
                {Object.entries(layoutLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>
              <SettingLabel id="cookies.position">Position</SettingLabel>
              <select value={form.cookie_consent_position} disabled={form.cookie_consent_layout === 'modal'}
                onChange={(event) => set('cookie_consent_position', event.target.value as ConsentPosition)}>
                {Object.entries(positionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>
              <SettingLabel id="cookies.theme">Colours</SettingLabel>
              <select value={form.cookie_consent_theme} onChange={(event) => set('cookie_consent_theme', event.target.value as ConsentTheme)}>
                {Object.entries(themeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>
              <SettingLabel id="cookies.accent">Button colour</SettingLabel>
              <span className={styles.colorRow}>
                <input type="color" aria-label="Pick the button colour"
                  value={accentError ? defaultCookieConsentSettings.cookie_consent_accent : form.cookie_consent_accent}
                  onChange={(event) => set('cookie_consent_accent', event.target.value)} />
                <input value={form.cookie_consent_accent} maxLength={7} aria-invalid={accentError ? true : undefined}
                  onChange={(event) => set('cookie_consent_accent', event.target.value)} />
              </span>
            </label>
          </div>
          {accentError && <span className={styles.fieldError}>{accentError}</span>}
          <label className={settingsStyles.checkboxRow}>
            <input type="checkbox" checked={form.cookie_consent_reopen_button}
              onChange={(event) => set('cookie_consent_reopen_button', event.target.checked)} />
            <SettingLabel id="cookies.reopen">Show a floating &ldquo;Cookie settings&rdquo; button after the visitor has chosen</SettingLabel>
          </label>
          <span className={settingsStyles.help}>
            Changing a choice should be as easy as making it. With the button off, visitors get a small link above the footer and
            signed-in people a Cookies tab on their dashboard. A link to <code>{cookieSettingsHash}</code> opens the same dialog.
          </span>
        </fieldset>

        <fieldset className={settingsStyles.fieldset}>
          <legend>Wording</legend>
          <label>
            <SettingLabel id="cookies.title">Title</SettingLabel>
            <input value={form.cookie_consent_title} maxLength={textLimits.title}
              onChange={(event) => set('cookie_consent_title', event.target.value)} />
          </label>
          <label>
            <SettingLabel id="cookies.message">Message</SettingLabel>
            <textarea rows={4} value={form.cookie_consent_message} maxLength={textLimits.message}
              onChange={(event) => set('cookie_consent_message', event.target.value)} />
          </label>
          <div className={styles.twoColumns}>
            <label>
              <SettingLabel id="cookies.buttons">&ldquo;Accept&rdquo; button</SettingLabel>
              <input value={form.cookie_consent_accept_label} maxLength={textLimits.label}
                onChange={(event) => set('cookie_consent_accept_label', event.target.value)} />
            </label>
            <label>
              &ldquo;Refuse&rdquo; button
              <input value={form.cookie_consent_reject_label} maxLength={textLimits.label}
                onChange={(event) => set('cookie_consent_reject_label', event.target.value)} />
            </label>
            <label>
              &ldquo;Choose&rdquo; button
              <input value={form.cookie_consent_customize_label} maxLength={textLimits.label}
                onChange={(event) => set('cookie_consent_customize_label', event.target.value)} />
            </label>
            <label>
              &ldquo;Save&rdquo; button
              <input value={form.cookie_consent_save_label} maxLength={textLimits.label}
                onChange={(event) => set('cookie_consent_save_label', event.target.value)} />
            </label>
          </div>
          <span className={settingsStyles.help}>
            &ldquo;Accept&rdquo; and &ldquo;Refuse&rdquo; are always shown at the same size and weight, so refusing is as easy as agreeing.
          </span>
          <div className={styles.twoColumns}>
            <label>
              <SettingLabel id="cookies.policy-page">Cookie policy page</SettingLabel>
              <input value={form.cookie_consent_policy_url} placeholder="/cookie-policy" aria-invalid={policyError ? true : undefined}
                onChange={(event) => set('cookie_consent_policy_url', event.target.value)} />
            </label>
            <label>
              Link text
              <input value={form.cookie_consent_policy_label} maxLength={textLimits.label}
                onChange={(event) => set('cookie_consent_policy_label', event.target.value)} />
            </label>
          </div>
          <span className={policyError ? styles.fieldError : settingsStyles.help}>
            {policyError || 'A path on this site or an https:// address. Leave empty to show no link.'}
          </span>
        </fieldset>

        <fieldset className={settingsStyles.fieldset}>
          <legend>What visitors can choose <SettingInfo id="cookies.categories" /></legend>
          <span className={settingsStyles.help}>
            &ldquo;Necessary&rdquo; is always shown and always on: the sign-in cookie, the sign-in token and this choice itself.
            Tick the optional groups you want to offer.
          </span>
          {consentCategories.map((name) => (
            <label key={name} className={settingsStyles.checkboxRow}>
              <input type="checkbox" checked={form.cookie_consent_categories.includes(name)}
                onChange={(event) => toggleCategory(name, event.target.checked)} />
              {categoryLabels[name]}
              {name === 'preferences' && ' — remembers the visitor’s language'}
              {name === 'analytics' && ' — the anonymous view counter, and your tracking tags if you assign them here'}
              {name === 'marketing' && ' — nothing in core uses it; for tags and plugins that advertise'}
            </label>
          ))}
          <label>
            <SettingLabel id="cookies.scripts-category">Tracking tags (Settings → SEO)</SettingLabel>
            <select value={form.cookie_consent_scripts_category}
              onChange={(event) => set('cookie_consent_scripts_category', event.target.value as ConsentScriptsCategory)}>
              {(Object.keys(scriptsCategoryLabels) as ConsentScriptsCategory[]).filter(offers).map((value) => (
                <option key={value} value={value}>{scriptsCategoryLabels[value]}</option>
              ))}
            </select>
          </label>
          <span className={settingsStyles.help}>
            The scripts you paste under Settings → SEO (Google Tag Manager and the like) are then neither written into the page nor run
            until the visitor allows that group. Code added in the Theme Editor is not held back.
          </span>
          <label className={settingsStyles.checkboxRow}>
            <input type="checkbox" checked={form.cookie_consent_respect_gpc}
              onChange={(event) => set('cookie_consent_respect_gpc', event.target.checked)} />
            <SettingLabel id="cookies.gpc">Treat a browser&rsquo;s &ldquo;Global Privacy Control&rdquo; signal as a refusal</SettingLabel>
          </label>
          <span className={settingsStyles.help}>Only matters with the &ldquo;tell and allow&rdquo; approach; &ldquo;ask first&rdquo; already refuses until the visitor says yes.</span>
        </fieldset>

        <fieldset className={settingsStyles.fieldset}>
          <legend>Memory</legend>
          <label>
            <SettingLabel id="cookies.days">Remember the choice for (days)</SettingLabel>
            <input type="number" min={1} max={395} value={form.cookie_consent_days}
              onChange={(event) => set('cookie_consent_days', Number(event.target.value) || 1)} />
          </label>
          <span className={settingsStyles.help}>Browsers cap a cookie at about 13 months, so 395 is the most that is honoured. Regulators often suggest six months.</span>
          <div className={settingsStyles.actions}>
            <span className={settingsStyles.help}>
              Policy version {form.cookie_consent_version}.{' '}
              {askAgainPending ? 'Everyone will be asked again once you save.' : 'Raise it to ask every visitor again — after adding an analytics tool, for example.'}
            </span>
            <button type="button" className={styles.secondary}
              onClick={() => set('cookie_consent_version', form.cookie_consent_version + 1)}>
              Ask everyone again
            </button>
            <SettingInfo id="cookies.ask-again" />
          </div>
        </fieldset>

        <fieldset className={settingsStyles.fieldset}>
          <legend>Cookies this site sets</legend>
          <table className={styles.table}>
            <thead><tr><th>Name</th><th>Group</th><th>Why, and for how long</th></tr></thead>
            <tbody>
              <tr>
                <td><code>rwp_session</code></td><td>Necessary</td>
                <td>
                  Keeps someone signed in. HttpOnly, so no script can read it; it holds the account id, an expiry and a signature, never the
                  Supabase token. Only set after signing in. Its length and SameSite policy are under{' '}
                  <a href="/admin?section=settings&tab=security">Session &amp; Security</a>.
                </td>
              </tr>
              <tr><td>Sign-in token</td><td>Necessary</td><td>Kept in the browser&rsquo;s storage by Supabase after sign-in, until sign-out.</td></tr>
              <tr><td><code>rwp_consent</code></td><td>Necessary</td><td>This choice: {form.cookie_consent_days} days, SameSite=Lax, readable by the page, no personal data.</td></tr>
              <tr><td><code>rwp_locale</code></td><td>Preferences</td><td>The visitor&rsquo;s chosen language, until cleared. Not stored without a yes.</td></tr>
              <tr><td><code>rwp_visitor</code></td><td>Statistics</td><td>A random id behind the view counter, hashed with a daily salt. Not stored without a yes.</td></tr>
            </tbody>
          </table>
          <span className={settingsStyles.help}>
            Plugins and tags you add can set more; the banner lists only what this site itself sets, plus a line for your tracking tags.
            A visitor who withdraws a group has this site&rsquo;s own entries, and the common analytics and advertising cookies on this domain, removed.
          </span>
        </fieldset>

        <div className={settingsStyles.actions}>
          {dirty && <span className={styles.unsaved}>Unsaved changes</span>}
          <button type="button" className={styles.secondary} disabled={busy}
            onClick={() => setForm({ ...defaultCookieConsentSettings, cookie_consent_version: form.cookie_consent_version })}>
            Restore defaults
          </button>
          <button type="submit" className={settingsStyles.saveButton} disabled={busy || Boolean(accentError) || Boolean(policyError)}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>

      <aside className={styles.previewColumn}>
        <h3 className={styles.previewHeading}>Live preview</h3>
        <LivePreview settings={form} />
      </aside>

      {toast && (
        <div className={styles.toast} role="status">
          <span aria-hidden="true">✓</span> {toast}
          <button type="button" className={styles.toastClose} aria-label="Dismiss" onClick={() => setToast('')}>×</button>
        </div>
      )}
    </div>
  );
}
