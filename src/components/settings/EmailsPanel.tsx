import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  accountEmailDefinitions, AUTH_CONFIRM_PATH, defaultAccountEmailSettings, normalizeAccountEmailSettings, safeSitePath,
} from '../../lib/accountEmails.js';
import { mergeEmailTemplate, renderEmailTemplate, templateOverrides } from '../../lib/emailTemplate.js';
import {
  fetchAccountEmailStatus, loadAccountEmailSettings, saveAccountEmailSettings, sendAccountEmailTest,
  type AccountEmailSettings, type AccountEmailStatus,
} from '../../lib/accountEmailsClient';
import MediaManager from '../MediaManager';
import { loadSettings } from '../../lib/settings';
import EmailTemplateEditor, { type EditableEmailTemplate } from './EmailTemplateEditor';
import styles from '../SiteSettings.module.css';
import SettingInfo, { SettingLabel } from './SettingInfo';

type TemplateId = keyof typeof accountEmailDefinitions;
type RedirectKey = 'confirm' | 'reset' | 'register';

const redirectChoices: Record<RedirectKey, { label: string; help: string; presets: Array<[string, string]> }> = {
  confirm: {
    label: 'After the confirmation link',
    help: 'Where someone lands once they have confirmed their email address. They are signed in by then.',
    presets: [
      ['', 'Where signing in usually leads (Settings → Accounts)'],
      ['/dashboard', 'The user dashboard'],
      ['/profile', 'The user profile page'],
      ['/', 'The home page'],
    ],
  },
  reset: {
    label: 'The password reset link opens',
    help: 'This page must show the lost-password form, which is where a new password is chosen. /lost-password always does.',
    presets: [['/lost-password', 'The lost password page (/lost-password)']],
  },
  register: {
    label: 'After registering, when no confirmation is needed',
    help: 'Only used when email confirmation is switched off in Supabase, so a new account is signed in straight away.',
    presets: [
      ['', 'Where signing in usually leads (Settings → Accounts)'],
      ['/dashboard', 'The user dashboard'],
      ['/profile', 'The user profile page'],
      ['/', 'The home page'],
    ],
  },
};

/** A preset, or "Another page on this site…" with its own box. */
function RedirectChoice({ which, value, onChange }: { which: RedirectKey; value: string; onChange: (next: string) => void }) {
  const choice = redirectChoices[which];
  const [custom, setCustom] = useState(!choice.presets.some(([path]) => path === value));
  return (
    <label>
      {choice.label}
      <select value={custom ? 'custom' : value} onChange={(event) => {
        const next = event.target.value;
        setCustom(next === 'custom');
        if (next !== 'custom') onChange(next);
      }}>
        {choice.presets.map(([path, text]) => <option key={path || 'default'} value={path}>{text}</option>)}
        <option value="custom">Another page on this site…</option>
      </select>
      {custom && <input value={value} placeholder="/welcome" onChange={(event) => onChange(event.target.value)} />}
      <span className={styles.help}>{choice.help} A path on this site, starting with /.</span>
    </label>
  );
}

/** Supabase's own template language, so the same wording can be pasted into the Supabase dashboard. */
const supabaseHtml = (template: EditableEmailTemplate, settings: AccountEmailSettings, siteTitle: string) => {
  const marker = 'https://rwp-supabase-link.invalid/';
  const html = renderEmailTemplate(template, {
    site_title: siteTitle,
    site_url: '{{ .SiteURL }}',
    display_name: '{{ .Data.display_name }}',
    email: '{{ .Email }}',
    confirm_url: marker,
    reset_url: marker,
  }, { color: settings.color, logo: { url: settings.logo_url, width: settings.logo_width, alt: siteTitle }, footer: settings.footer.replace(/\{site_title\}/g, siteTitle), buttonUrl: marker });
  return { subject: html.subject.replace(/\{\{ \.Data\.display_name \}\}/g, '').trim(), html: html.html.split(marker).join('{{ .ConfirmationURL }}') };
};

/**
 * Settings → Emails: the account emails (registration confirmation, password reset, new-user notice),
 * who sends them and where their links lead. Plugin emails (the shop's order emails, the marketplace's
 * licence emails) are worded on their own settings screens with the same editor.
 */
export default function EmailsPanel() {
  const [settings, setSettings] = useState<AccountEmailSettings>(() => normalizeAccountEmailSettings(defaultAccountEmailSettings));
  const [status, setStatus] = useState<AccountEmailStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [siteTitle, setSiteTitle] = useState('Your site');
  const [siteLogo, setSiteLogo] = useState('');
  const [pickingLogo, setPickingLogo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copied, setCopied] = useState('');

  const refreshStatus = () => fetchAccountEmailStatus()
    .then((next) => { setStatus(next); setStatusError(''); })
    .catch((statusFailure: unknown) => setStatusError(statusFailure instanceof Error ? statusFailure.message : 'The email status could not be read.'));

  useEffect(() => {
    void Promise.all([
      loadAccountEmailSettings(true),
      loadSettings().catch(() => null),
    ]).then(([loaded, site]) => {
      setSettings(loaded);
      if (site?.site_title) setSiteTitle(site.site_title);
      if (site?.site_logo) setSiteLogo(new URL(site.site_logo, window.location.origin).href);
    }).catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'The email settings could not be loaded.'))
      .finally(() => setLoading(false));
    void refreshStatus();
  }, []);

  const update = <K extends keyof AccountEmailSettings>(key: K, value: AccountEmailSettings[K]) =>
    setSettings((current) => ({ ...current, [key]: value }));
  const setRedirect = (key: RedirectKey, value: string) =>
    setSettings((current) => ({ ...current, redirects: { ...current.redirects, [key]: value } }));
  const setTemplate = (id: TemplateId, value: EditableEmailTemplate) =>
    setSettings((current) => ({ ...current, templates: { ...current.templates, [id]: value } }));

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const samples = useMemo(() => ({
    site_title: siteTitle,
    site_url: origin,
    display_name: 'Sam Example',
    email: 'sam@example.com',
    confirm_url: `${origin}${AUTH_CONFIRM_PATH}?token_hash=sample&type=test`,
    reset_url: `${origin}${AUTH_CONFIRM_PATH}?token_hash=sample&type=test`,
    users_url: `${origin}/admin?section=users`,
  }), [origin, siteTitle]);

  const siteSends = settings.sender === 'site';
  const ready = status?.canSend === true;
  // Emails Supabase sends while it is the sender, whose wording was changed here and so is not what goes out.
  const unusedWording = siteSends ? [] : Object.keys(templateOverrides(accountEmailDefinitions, settings.templates))
    .filter((id) => accountEmailDefinitions[id as TemplateId]?.supabaseTemplate)
    .map((id) => accountEmailDefinitions[id as TemplateId].label);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      for (const key of Object.keys(redirectChoices) as RedirectKey[]) {
        const value = settings.redirects[key].trim();
        if (value && !safeSitePath(value)) {
          throw new Error(`${redirectChoices[key].label}: "${value}" is not a path on this site. Use something like /welcome.`);
        }
      }
      // The address the administrator is using is the site's address for email links, unless the server
      // pins one (SITE_URL). Saved here, never taken from a visitor's request.
      await saveAccountEmailSettings({ ...settings, site_url: status?.siteUrlFromEnv ? settings.site_url : (settings.site_url || origin) });
      const reloaded = await loadAccountEmailSettings(true);
      setSettings(reloaded);
      setFeedback(!siteSends && unusedWording.length
        ? `Email settings saved. Supabase still sends ${unusedWording.join(' and ')}, so the wording here is not used until “This site sends them” is chosen.`
        : 'Email settings saved.');
      void refreshStatus();
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : 'The email settings could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const copyForSupabase = async (id: TemplateId) => {
    const { subject, html } = supabaseHtml(settings.templates[id], settings, siteTitle);
    try {
      await navigator.clipboard.writeText(html);
      setCopied(`${accountEmailDefinitions[id].label}: the HTML is on your clipboard. Subject to use: “${subject}”.`);
    } catch {
      setCopied('Your browser did not allow copying. Use Preview and copy the text by hand.');
    }
  };

  if (loading) return <div className={styles.loading} role="status">Loading email settings…</div>;


  return (
    <>
      {error && <div className={styles.error} role="alert"><span>{error}</span></div>}
      {feedback && <div className={styles.success} role="status">{feedback}</div>}

      <form className={styles.form} onSubmit={submit}>
        <fieldset className={styles.fieldset}>
          <legend>Who sends account emails <SettingInfo id="emails.sender" /></legend>
          <label className={styles.checkboxRow}>
            <input type="radio" name="sender" checked={!siteSends} onChange={() => update('sender', 'supabase')} />
            Supabase sends them (default). Their wording is edited in the Supabase dashboard; use “Copy for Supabase” below.
          </label>
          <label className={styles.checkboxRow}>
            <input type="radio" name="sender" checked={siteSends} onChange={() => update('sender', 'site')} />
            This site sends them, with the wording below and through Settings → Integrations → Email.
          </label>
          {statusError && <div className={styles.warning}>{statusError}</div>}
          {unusedWording.length > 0 && (
            <div className={styles.warning} role="note">
              <strong>Your wording for {unusedWording.join(' and ')} is not being sent.</strong> Supabase sends these emails
              itself, from its own address and with the template in the Supabase dashboard, so new accounts get Supabase’s
              email. To send yours, choose “This site sends them” and fill in Settings → Integrations → Email (the server also
              needs SUPABASE_SECRET_KEY). Or paste it into Supabase with “Copy for Supabase” below.
            </div>
          )}
          {status && siteSends && !ready && (
            <div className={styles.warning}>
              <strong>The site cannot send them yet, so Supabase keeps sending its own.</strong> {status.reason}
            </div>
          )}
          {status && siteSends && ready && (
            <p className={styles.help}>Ready: confirmation and reset links will open {status.siteUrl}{AUTH_CONFIRM_PATH}.</p>
          )}
          {siteSends && (
            <label>
              <SettingLabel id="emails.from-name">“From” name</SettingLabel>
              <input value={settings.from_name} placeholder="The name on the Email card" onChange={(event) => update('from_name', event.target.value)} />
              <span className={styles.help}>The sending address itself is set on the Email card in Settings → Integrations, because mail services only accept a verified sender.</span>
            </label>
          )}
          <label>
            <SettingLabel id="emails.site-url">Site address used in email links</SettingLabel>
            <input value={status?.siteUrlFromEnv ? status.siteUrl : (settings.site_url || origin)} disabled={status?.siteUrlFromEnv}
              onChange={(event) => update('site_url', event.target.value)} placeholder={origin} />
            <span className={styles.help}>
              {status?.siteUrlFromEnv
                ? 'Set by SITE_URL on the server.'
                : 'Saved from the address you are using now. Links in emails are built from it, never from the visitor’s request.'}
            </span>
          </label>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend>Where the links lead <SettingInfo id="emails.redirects" /></legend>
          <RedirectChoice which="confirm" value={settings.redirects.confirm} onChange={(next) => setRedirect('confirm', next)} />
          <RedirectChoice which="reset" value={settings.redirects.reset} onChange={(next) => setRedirect('reset', next)} />
          <RedirectChoice which="register" value={settings.redirects.register} onChange={(next) => setRedirect('register', next)} />
          {!siteSends && (
            <div className={styles.warning}>
              Supabase only sends people to addresses on its allow list. Add <code>{origin}/**</code> under
              Supabase → Authentication → URL Configuration → Redirect URLs, or the links fall back to the Site URL there.
            </div>
          )}
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend>What the forms say</legend>
          <label>
            <SettingLabel id="emails.after-register">After registering</SettingLabel>
            <textarea rows={2} value={settings.register_notice} onChange={(event) => update('register_notice', event.target.value)} />
            <span className={styles.help}>{'{email}'} is replaced by the address that was typed.</span>
          </label>
          <label>
            <SettingLabel id="emails.after-reset">After asking for a password reset</SettingLabel>
            <textarea rows={2} value={settings.reset_notice} onChange={(event) => update('reset_notice', event.target.value)} />
            <span className={styles.help}>The same text whether or not the address has an account, so the form cannot be used to find out who is registered.</span>
          </label>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend>Look</legend>
          <label>
            <SettingLabel id="emails.color">Header and button colour</SettingLabel>
            <input type="color" value={settings.color} onChange={(event) => update('color', event.target.value)} />
          </label>
          <label>
            <SettingLabel id="emails.logo">Logo</SettingLabel>
            <span className={styles.iconRow}>
              {settings.logo_url && <img className={styles.logoPreview} src={settings.logo_url} alt="" />}
              <input value={settings.logo_url} placeholder="https://example.com/logo.png" onChange={(event) => update('logo_url', event.target.value)} />
              <button type="button" className={styles.secondaryButton} onClick={() => setPickingLogo(true)}>Choose from Media Library</button>
              {siteLogo && siteLogo !== settings.logo_url && (
                <button type="button" className={styles.secondaryButton} onClick={() => update('logo_url', siteLogo)}>Use the site logo</button>
              )}
              {settings.logo_url && <button type="button" className={styles.secondaryButton} onClick={() => update('logo_url', '')}>Remove</button>}
            </span>
            <span className={styles.help}>Shown at the top of every email this site sends: account, shop and marketplace emails. It must be an https:// address, because the email is opened away from your site. PNG or JPG works in every mail app; SVG does not.</span>
            {!siteSends && (
              <span className={styles.help} role="note">
                <strong>Not used yet:</strong> Supabase is sending the account emails (confirm, reset), and it ignores this logo and any custom layout.
                Under “Who sends account emails”, choose “This site sends them” and fill in Settings → Integrations → Email, or use “Copy for Supabase” on an email.
                Shop and marketplace emails already use the logo.
              </span>
            )}
          </label>
          <label>
            <SettingLabel id="emails.logo-width">Logo width (pixels)</SettingLabel>
            <input type="number" min={40} max={400} value={settings.logo_width} onChange={(event) => update('logo_width', Number(event.target.value) || 160)} />
          </label>
          <label>
            <SettingLabel id="emails.footer">Footer text</SettingLabel>
            <input value={settings.footer} onChange={(event) => update('footer', event.target.value)} />
            <span className={styles.help}>Small print under every account email. {'{site_title}'} works here.</span>
          </label>
        </fieldset>

        <fieldset className={styles.fieldset}>
          <legend>The emails <SettingInfo id="emails.templates" /></legend>
          {copied && <p className={styles.help} role="status">{copied}</p>}
          {(Object.keys(accountEmailDefinitions) as TemplateId[]).map((id) => {
            const definition = accountEmailDefinitions[id];
            const supabaseOnly = !siteSends && definition.supabaseTemplate;
            return (
              <EmailTemplateEditor
                key={id}
                label={definition.label}
                description={`${definition.description}${supabaseOnly ? ` While Supabase sends it, paste this wording into Supabase → Authentication → Email Templates → ${definition.supabaseTemplate}.` : ''}${!siteSends && !definition.supabaseTemplate ? ' Only sent while this site sends account emails.' : ''}`}
                recipient={definition.recipient}
                placeholders={[...definition.placeholders]}
                value={settings.templates[id]}
                defaults={mergeEmailTemplate(definition.defaults, {})}
                onChange={(next) => setTemplate(id, next)}
                sampleValues={samples}
                sampleButtonUrl={samples[definition.buttonPlaceholder as keyof typeof samples]}
                color={settings.color}
                logo={{ url: settings.logo_url, width: settings.logo_width, alt: siteTitle }}
                footer={settings.footer.replace(/\{site_title\}/g, siteTitle)}
                showEnabled={siteSends || !definition.supabaseTemplate}
                onTest={() => sendAccountEmailTest(id, settings)}
                actions={definition.supabaseTemplate ? (
                  <button type="button" className={styles.secondaryButton} onClick={() => void copyForSupabase(id)}>Copy for Supabase</button>
                ) : null}
              />
            );
          })}
          <label>
            <SettingLabel id="emails.admin-notice">New registration notice goes to</SettingLabel>
            <input value={settings.admin_recipients} placeholder="The admin email under Settings → Site" onChange={(event) => update('admin_recipients', event.target.value)} />
            <span className={styles.help}>Comma-separated addresses. Only used while the site sends account emails.</span>
          </label>
          <p className={styles.help}>
            Email address changes are still confirmed by Supabase’s own “Change Email Address” template.
            Shop and marketplace emails are worded on their own settings screens (Shop → Settings → Emails, Marketplace → Emails).
          </p>
        </fieldset>

        <div className={styles.actions}>
          <button type="submit" className={styles.saveButton} disabled={saving}>{saving ? 'Saving…' : 'Save email settings'}</button>
        </div>
      </form>
      {pickingLogo && (
        <MediaManager
          heading="Choose an email logo"
          onClose={() => setPickingLogo(false)}
          onSelect={(item) => {
            setPickingLogo(false);
            update('logo_url', new URL(item.url, window.location.origin).href);
          }}
        />
      )}
    </>
  );
}
