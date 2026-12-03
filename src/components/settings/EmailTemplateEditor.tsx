import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { placeholdersIn, renderEmailTemplate } from '../../lib/emailTemplate.js';
import type { Editor } from '@tiptap/react';
import ClassicEditor from '../ClassicEditor';
import styles from './EmailTemplateEditor.module.css';

/** One editable email: what `src/lib/emailTemplate.js` renders. */
export interface EditableEmailTemplate {
  enabled: boolean;
  /** 'custom': the message is a complete HTML email, sent as written (no header bar, logo, button or footer added). */
  layout?: 'standard' | 'custom';
  subject: string;
  heading: string;
  body: string;
  button_label: string;
}

export interface EmailTemplateEditorProps {
  label: string;
  description?: string;
  /** Who receives it, in words ("The customer"). */
  recipient?: string;
  /** The `{names}` this email fills in. */
  placeholders: string[];
  value: EditableEmailTemplate;
  defaults: EditableEmailTemplate;
  onChange: (next: EditableEmailTemplate) => void;
  /** Values the preview fills the placeholders with. */
  sampleValues?: Record<string, string>;
  /** The address the preview's button opens; no button is drawn without one. */
  sampleButtonUrl?: string;
  color?: string;
  /** Logo drawn above the heading: an https:// image address and its width. */
  logo?: { url: string; width: number; alt?: string };
  footer?: string;
  /** Hide the on/off switch for an email that is always sent. */
  showEnabled?: boolean;
  /** Hide the button field for an email that has no button. */
  showButton?: boolean;
  /** Markup the real email adds after the text (an order table), for the preview only. */
  previewExtraHtml?: string;
  /** Sends a sample; resolves to the sentence to show. */
  onTest?: () => Promise<string>;
  /** Extra actions under the fields (e.g. "Copy for Supabase"). */
  actions?: ReactNode;
  /** Open on first render. */
  defaultOpen?: boolean;
}

const looksLikeHtml = (text: string) => /<\/?[a-z][\s\S]*?>/i.test(text);

/** Plain template text as the HTML the editor shows: blank lines are paragraphs, **text** is bold. */
export const plainToEditorHtml = (text: string): string => {
  if (looksLikeHtml(text)) return text;
  const escape = (part: string) => part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p>${escape(paragraph.trim()).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>')}</p>`).join('');
};

/** A complete, editable email to start the custom layout from. Placeholders are filled when it is sent. */
const starterLayout = (bodyHtml: string, buttonPlaceholder: string, accent: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:24px 0">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;font-family:Helvetica,Arial,sans-serif">
      <tr><td align="center" style="padding:24px"><img src="{logo_url}" width="{logo_width}" alt="{site_title}" style="display:block;border:0;max-width:100%"></td></tr>
      <tr><td style="background:${accent};padding:32px 24px;color:#ffffff"><h1 style="margin:0;font-size:24px;line-height:1.3">{site_title}</h1></td></tr>
      <tr><td style="padding:24px;font-size:16px;line-height:1.55;color:#333333">
        ${bodyHtml}
        {details}
      </td></tr>${buttonPlaceholder ? `
      <tr><td align="center" style="padding:0 24px 32px"><a href="{${buttonPlaceholder}}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:bold">Open</a></td></tr>` : ''}
      <tr><td align="center" style="padding:16px 24px;background:#f0f0f1;color:#777777;font-size:12px">{site_title}</td></tr>
    </table>
  </td></tr>
</table>`;

type FieldName = 'subject' | 'heading' | 'body' | 'button_label';

/**
 * The editor every editable email uses — account emails under Settings → Emails, the shop's order emails,
 * the marketplace's licence emails. Plain text with `{placeholders}`; the preview is drawn by the same
 * renderer that sends the email, inside a sandboxed frame.
 */
export default function EmailTemplateEditor({
  label, description, recipient, placeholders, value, defaults, onChange, sampleValues = {}, sampleButtonUrl = '',
  color, logo, footer = '', showEnabled = true, showButton = true, previewExtraHtml = '', onTest, actions, defaultOpen = false,
}: EmailTemplateEditorProps) {
  const [preview, setPreview] = useState(false);
  const bodyEditor = useRef<Editor | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const lastField = useRef<FieldName>('body');
  const refs = {
    subject: useRef<HTMLInputElement>(null),
    heading: useRef<HTMLInputElement>(null),
    button_label: useRef<HTMLInputElement>(null),
  };

  const custom = value.layout === 'custom';
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const buttonPlaceholder = placeholders.find((name) => /_url$/.test(name)) || '';

  const set = (field: keyof EditableEmailTemplate, next: string | boolean) => onChange({ ...value, [field]: next });

  const chooseLayout = (layout: 'standard' | 'custom') => {
    if (layout === (value.layout || 'standard')) return;
    if (layout === 'custom') {
      const words = plainToEditorHtml(value.body);
      onChange({ ...value, layout, body: looksLikeHtml(value.body) && /<(table|div)\b/i.test(value.body) ? value.body : starterLayout(words, buttonPlaceholder, color || '#2271b1') });
    } else {
      onChange({ ...value, layout, body: defaults.body });
    }
  };

  /** Puts `{name}` where the cursor was in the field last used. */
  const insert = (name: string) => {
    const field = lastField.current;
    const token = `{${name}}`;
    if (field === 'body' && !custom) {
      bodyEditor.current?.chain().focus().insertContent(token).run();
      return;
    }
    const element = field === 'body' ? sourceRef.current : refs[field].current;
    const current = value[field];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    set(field, `${current.slice(0, start)}${token}${current.slice(end)}`);
    window.requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  // Plain-text wording (the defaults, older edits) opens in the editor as paragraphs; the first edit saves HTML.
  const editorHtml = useMemo(() => plainToEditorHtml(value.body), [value.body]);

  const unknown = useMemo(() => {
    const allowed = new Set([...placeholders, ...(custom ? ['logo_url', 'logo_width', 'details'] : [])]);
    return [...new Set([value.subject, value.heading, value.body, value.button_label].flatMap(placeholdersIn))]
      .filter((name) => !allowed.has(name));
  }, [placeholders, value, custom]);

  const rendered = useMemo(() => (preview
    ? renderEmailTemplate(value, sampleValues, { color, logo, footer, buttonUrl: sampleButtonUrl, extraHtml: previewExtraHtml })
    : null), [preview, value, sampleValues, color, logo, footer, sampleButtonUrl, previewExtraHtml]);

  const changed = (['subject', 'heading', 'body', 'button_label'] as FieldName[]).some((field) => value[field] !== defaults[field])
    || (value.layout || 'standard') !== (defaults.layout || 'standard');

  const test = async () => {
    if (!onTest) return;
    setTesting(true);
    setTestMessage(null);
    try {
      setTestMessage({ ok: true, text: await onTest() });
    } catch (error) {
      setTestMessage({ ok: false, text: error instanceof Error ? error.message : 'The test email could not be sent.' });
    } finally {
      setTesting(false);
    }
  };

  const field = (name: Exclude<FieldName, 'body'>, text: string, hint?: string) => (
    <label className={styles.field}>
      <span>{text}</span>
      <input ref={refs[name] as RefObject<HTMLInputElement>} value={value[name]} placeholder={defaults[name]}
        onFocus={() => { lastField.current = name; }} onChange={(event) => set(name, event.target.value)} />
      {hint && <small>{hint}</small>}
    </label>
  );

  return (
    <details className={styles.editor} open={defaultOpen}>
      <summary className={styles.summary}>
        <span className={styles.title}>
          <strong>{label}</strong>
          {recipient && <small>To: {recipient}</small>}
        </span>
        <span className={value.enabled || !showEnabled ? styles.on : styles.off}>
          {showEnabled ? (value.enabled ? 'On' : 'Off') : 'Always sent'}{changed ? ' · edited' : ''}
        </span>
      </summary>
      <div className={styles.body}>
        {description && <p className={styles.description}>{description}</p>}
        {showEnabled && (
          <label className={styles.toggle}>
            <input type="checkbox" checked={value.enabled} onChange={(event) => set('enabled', event.target.checked)} />
            Send this email
          </label>
        )}
        <fieldset className={styles.layoutChoice}>
          <legend>Layout</legend>
          <label>
            <input type="radio" name={`layout-${label}`} checked={!custom} onChange={() => chooseLayout('standard')} />
            Standard: your text inside the site's header, logo, button and footer
          </label>
          <label>
            <input type="radio" name={`layout-${label}`} checked={custom} onChange={() => chooseLayout('custom')} />
            Custom HTML: the whole email, sent exactly as you write it
          </label>
        </fieldset>
        {field('subject', 'Subject')}
        {!custom && field('heading', 'Heading', 'The large text at the top of the email. Leave empty for no heading bar.')}
        {custom ? (
          <label className={styles.field}>
            <span>HTML of the whole email</span>
            <textarea ref={sourceRef} className={styles.source} rows={20} spellCheck={false} value={value.body}
              onFocus={() => { lastField.current = 'body'; }} onChange={(event) => set('body', event.target.value)} />
            <small>
              Sent as written: tables, divs, inline CSS, background images, gradients and a style block all work. Use https:// for
              images. Scripts, iframes, forms and event handlers are removed, and so are links and CSS that are not http(s).
              {'{logo_url}'} and {'{logo_width}'} are the logo set under Look; {'{details}'} marks where this email's own block goes
              (an order table, a licence key). Without it, that block is added at the end.
            </small>
          </label>
        ) : (
        <div className={styles.field} onFocus={() => { lastField.current = 'body'; }}>
          <span>Message</span>
          <ClassicEditor value={editorHtml} onChange={(html) => set('body', html)} onEditor={(editor) => { bodyEditor.current = editor; }}
            placeholder={defaults.body} />
          <small>Format it like a page: headings, lists, links, colours, images from the Media Library. Click a placeholder below to insert it where the cursor is. The accent colour, logo and footer are set above. For a fully designed email, choose Custom HTML above.</small>
        </div>
        )}
        {showButton && !custom && field('button_label', 'Button text', 'The button opens the link this email is about.')}

        <div className={styles.placeholders} aria-label="Placeholders">
          <span>Insert:</span>
          {[...placeholders, ...(custom ? ['logo_url', 'logo_width', 'details'] : [])].map((name) => (
            <button key={name} type="button" className={styles.chip} onClick={() => insert(name)} title={`Insert {${name}} where the cursor is`}>
              {`{${name}}`}
            </button>
          ))}
        </div>
        {unknown.length > 0 && (
          <p className={styles.warning} role="alert">
            Not a placeholder of this email, so it is sent exactly as typed: {unknown.map((name) => `{${name}}`).join(', ')}
          </p>
        )}

        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={() => setPreview((open) => !open)}>
            {preview ? 'Hide preview' : 'Preview'}
          </button>
          {onTest && (
            <button type="button" className={styles.button} disabled={testing} onClick={() => void test()}>
              {testing ? 'Sending…' : 'Send me a test'}
            </button>
          )}
          <button type="button" className={styles.button} disabled={!changed}
            onClick={() => onChange({ ...defaults, enabled: value.enabled })}>
            Restore the original wording
          </button>
          {actions}
        </div>
        {testMessage && <p className={testMessage.ok ? styles.ok : styles.warning} role="status">{testMessage.text}</p>}
        {rendered && (
          <div className={styles.preview}>
            <p className={styles.previewSubject}><strong>Subject:</strong> {rendered.subject}</p>
            {/* No scripts, no same-origin access: the preview can only draw. */}
            <iframe title={`Preview: ${label}`} sandbox="" srcDoc={rendered.html} className={styles.frame} />
          </div>
        )}
      </div>
    </details>
  );
}
