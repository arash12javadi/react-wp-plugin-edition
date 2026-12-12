import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import BootSplash from '../BootSplash';
import {
  defaultPreloaderSettings, normalizePreloaderSettings, preloaderImageAnimations, preloaderPlacements, preloaderStyles,
  safePreloaderImage,
} from '../../lib/preloader.js';
import { loadPreloaderSettings, savePreloaderSettings, type PreloaderSettings } from '../../lib/preloaderClient';
import styles from '../SiteSettings.module.css';
import panel from './PreloaderPanel.module.css';
import SettingInfo, { SettingLabel } from './SettingInfo';

const MediaManager = lazy(() => import('../MediaManager'));

type ColourKey = 'background' | 'accent' | 'text_color';
const colourFields: Array<[ColourKey, string, string, string]> = [
  ['background', 'Background colour', '#f7f8fc', 'Behind everything on the loading screen.'],
  ['accent', 'Accent colour', '#31476a', 'The progress bar, the spinner and the dots.'],
  ['text_color', 'Text colour', '#475569', 'The name and the status line.'],
];

/**
 * Settings → Loading Screen: what visitors see while the site starts — the animated React-WP logo, a
 * spinner, dots, a thin bar, the site's own image, or nothing — and its colours, text and extra CSS.
 * The preview below is the real loading screen component, drawn with the settings on screen.
 */
export default function PreloaderPanel() {
  const [form, setForm] = useState<PreloaderSettings>(() => normalizePreloaderSettings(defaultPreloaderSettings));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [picking, setPicking] = useState(false);
  const [imageDraft, setImageDraft] = useState('');

  useEffect(() => {
    void loadPreloaderSettings()
      .then((loaded) => { setForm(loaded); setImageDraft(loaded.image_url); })
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'The loading screen settings could not be loaded.'))
      .finally(() => setLoading(false));
  }, []);

  const set = <K extends keyof PreloaderSettings>(key: K, value: PreloaderSettings[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      if (form.style === 'image' && !safePreloaderImage(imageDraft)) {
        throw new Error('Choose an image, or enter an address starting with https:// or with / for a file on this site.');
      }
      const next = normalizePreloaderSettings({ ...form, image_url: imageDraft });
      await savePreloaderSettings(next);
      setForm(next);
      setFeedback('Loading screen saved. It shows from the next page load.');
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : 'The loading screen could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className={styles.loading} role="status">Loading the loading screen settings…</div>;

  const preview = normalizePreloaderSettings({ ...form, image_url: imageDraft, enabled: true });

  return (
    <>
      {error && <div className={styles.error} role="alert"><span>{error}</span></div>}
      {feedback && <div className={styles.success} role="status">{feedback}</div>}

      <form className={styles.form} onSubmit={submit}>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={form.enabled} onChange={(event) => set('enabled', event.target.checked)} />
          <SettingLabel id="loading-screen.enabled">Show a loading screen while the site starts</SettingLabel>
        </label>
        {!form.enabled && (
          <p className={styles.help}>Without one, visitors see an empty page for the moment it takes the site to start.</p>
        )}

        <label>
          <SettingLabel id="loading-screen.where">Where</SettingLabel>
          <select value={form.show_on} disabled={!form.enabled} onChange={(event) => set('show_on', event.target.value as PreloaderSettings['show_on'])}>
            {Object.entries(preloaderPlacements).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>

        <fieldset className={styles.fieldset} disabled={!form.enabled}>
          <legend>Animation <SettingInfo id="loading-screen.style" /></legend>
          <div className={panel.styles}>
            {Object.entries(preloaderStyles).map(([value, text]) => (
              <label key={value} className={`${panel.style} ${form.style === value ? panel.styleActive : ''}`}>
                <input type="radio" name="preloader-style" value={value} checked={form.style === value}
                  onChange={() => set('style', value as PreloaderSettings['style'])} />
                {text}
              </label>
            ))}
          </div>

          {form.style === 'image' && (
            <>
              <label>
                <SettingLabel id="loading-screen.image">Image</SettingLabel>
                <span className={styles.iconRow}>
                  {safePreloaderImage(imageDraft) && <img className={styles.iconPreview} src={safePreloaderImage(imageDraft)} alt="" />}
                  <input value={imageDraft} placeholder="https://… or /uploads/logo.svg" onChange={(event) => setImageDraft(event.target.value)} />
                  <button type="button" className={styles.secondaryButton} onClick={() => setPicking(true)}>Choose from Media</button>
                </span>
                <span className={styles.help}>A logo, an animated GIF, SVG or WebP. Transparent images work best.</span>
              </label>
              <label>
                <SettingLabel id="loading-screen.image-size">Image size: {form.image_size}px</SettingLabel>
                <input type="range" min={24} max={320} step={4} value={form.image_size} onChange={(event) => set('image_size', Number(event.target.value))} />
              </label>
              <label>
                <SettingLabel id="loading-screen.image-animation">Image animation</SettingLabel>
                <select value={form.image_animation} onChange={(event) => set('image_animation', event.target.value as PreloaderSettings['image_animation'])}>
                  {Object.entries(preloaderImageAnimations).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                </select>
              </label>
            </>
          )}
        </fieldset>

        <fieldset className={styles.fieldset} disabled={!form.enabled}>
          <legend>Text</legend>
          <label>
            <SettingLabel id="loading-screen.title">Name under the animation</SettingLabel>
            <input value={form.title} placeholder="Leave empty for none" onChange={(event) => set('title', event.target.value)} />
            <span className={styles.help}>“React-WP” shows the built-in two-colour name. Most sites put their own name here, or leave it empty.</span>
          </label>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={form.show_status} onChange={(event) => set('show_status', event.target.checked)} />
            <SettingLabel id="loading-screen.label">Show what is loading (“Loading the page…”)</SettingLabel>
          </label>
          <label className={styles.checkboxRow}>
            <input type="checkbox" checked={form.show_progress} onChange={(event) => set('show_progress', event.target.checked)} />
            <SettingLabel id="loading-screen.progress">Show the progress bar</SettingLabel>
          </label>
        </fieldset>

        <fieldset className={styles.fieldset} disabled={!form.enabled}>
          <legend>Colours <SettingInfo id="loading-screen.colours" /></legend>
          {colourFields.map(([key, label, fallback, help]) => (
            <div key={key} className={panel.colour}>
              <label className={styles.checkboxRow}>
                <input type="checkbox" checked={Boolean(form[key])} onChange={(event) => set(key, event.target.checked ? fallback : '')} />
                {label}
              </label>
              {form[key] && <input type="color" aria-label={label} value={form[key]} onChange={(event) => set(key, event.target.value)} />}
              <span className={styles.help}>{form[key] ? help : 'The built-in colour.'}</span>
            </div>
          ))}
        </fieldset>

        <details className={styles.fieldset}>
          <summary>Custom CSS (advanced)</summary>
          <label>
            <SettingLabel id="loading-screen.css">CSS for the loading screen</SettingLabel>
            <textarea rows={6} spellCheck={false} value={form.custom_css} placeholder={'.rwp-boot { background: linear-gradient(#fff, #eef2ff); }'}
              onChange={(event) => set('custom_css', event.target.value)} />
            <span className={styles.help}>
              Applied before the page is drawn. The screen is <code>.rwp-boot</code>; its parts are <code>.rwp-boot-logo</code>,{' '}
              <code>.rwp-boot-name</code>, <code>.rwp-boot-label</code>, <code>.rwp-boot-track</code> and <code>.rwp-boot-fill</code>.
            </span>
          </label>
        </details>

        <div>
          <p className={styles.help}><strong>Preview</strong> (with the text the site shows while it starts)</p>
          <div className={panel.preview}>
            {preview.custom_css && <style>{preview.custom_css}</style>}
            <BootSplash label="Loading the page…" progress={0.55} preview={preview} />
          </div>
          <p className={styles.help}>
            A server that renders the page (npm start) shows changes on the very next visit. On Vercel, each browser picks them up
            on its next visit, and a new visitor sees them once the site has been deployed again.
          </p>
        </div>

        <div className={styles.actions}>
          <button type="submit" className={styles.saveButton} disabled={saving}>{saving ? 'Saving…' : 'Save loading screen'}</button>
          <button type="button" className={styles.secondaryButton} onClick={() => { setForm(normalizePreloaderSettings(defaultPreloaderSettings)); setImageDraft(''); }}>
            Back to the default
          </button>
        </div>
      </form>

      {picking && (
        <Suspense fallback={null}>
          <MediaManager heading="Choose a loading screen image" onClose={() => setPicking(false)}
            onSelect={(item) => { setImageDraft(item.url); setPicking(false); }} />
        </Suspense>
      )}
    </>
  );
}
