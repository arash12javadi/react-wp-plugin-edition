/**
 * Editable email templates: one renderer for every email an owner, a client or a seller can reword.
 *
 * Plain JavaScript, like `scriptSanitizer.js`, because three places import it as it is: the core server
 * (`server/accountEmails.mjs`), plugin servers (`plugins/<id>/server*.mjs`, which `npm start` runs without
 * a build) and the browser, whose editors preview a template with the very function that will send it.
 *
 * A template is plain text, never HTML. The people editing it are site owners and shop managers, not
 * developers, and a text box cannot break an email's layout or smuggle markup into a customer's inbox:
 *
 *   - `{placeholder}` is replaced by a value (`{site_title}`, `{order_number}` …). An unknown name is left
 *     exactly as typed, so a typo is visible in the preview instead of silently vanishing.
 *   - A blank line starts a new paragraph; a single line break stays a line break.
 *   - `**text**` is bold.
 *   - An `https://` address typed into the template becomes a link. A *value* is never turned into a link
 *     unless its placeholder is a link by name (`…_url`): a customer who calls themselves
 *     "https://phishing.example" must not become a clickable link in the shop owner's inbox.
 *
 * Every value is HTML-escaped where it is inserted, so nothing a visitor typed can become markup.
 */

const PLACEHOLDER = /\{([a-z][a-z0-9_]{0,40})\}/g;
// A private-use character marks where a value goes while the template is formatted; it is removed from typed text first.
const MARK = /\uE000(\d+)\uE000/g;

/** Field limits, so a stored row cannot grow without bound. */
export const EMAIL_TEMPLATE_LIMITS = Object.freeze({ subject: 200, heading: 200, body: 6000, button_label: 80 });

export const escapeEmailHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const has = (values, name) => Boolean(values) && Object.prototype.hasOwnProperty.call(values, name)
  && values[name] !== null && values[name] !== undefined;

const isWebUrl = (value) => /^https?:\/\/[^\s"'<>]+$/i.test(String(value || '').trim());

/** A colour for inline styles: `#abc`/`#aabbcc` only, anything else falls back. */
export const safeEmailColor = (value, fallback = '#2271b1') => {
  const text = String(value || '').trim();
  return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(text) ? text : fallback;
};

/** Subject lines and headings: placeholders filled, nothing else. The result is plain text. */
export function fillPlaceholders(text, values = {}) {
  return String(text ?? '').replace(PLACEHOLDER, (match, name) => (has(values, name) ? String(values[name]) : match));
}

/** The placeholder names a text uses, for an editor that warns about unknown ones. */
export function placeholdersIn(text) {
  return [...new Set([...String(text ?? '').matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

const link = (url, color) => `<a href="${url}" style="color:${color};word-break:break-all">${url}</a>`;

/**
 * Body text to HTML paragraphs. Values are swapped for markers first, so the template's own formatting
 * (links, bold) is applied to the template's own words only, then each value goes in escaped.
 */
export function bodyToHtml(text, values = {}, { color = '#2271b1' } = {}) {
  const inserted = [];
  const marked = String(text ?? '').replace(/\uE000/g, '').replace(PLACEHOLDER, (match, name) => {
    if (!has(values, name)) return match;
    inserted.push([name, String(values[name])]);
    return `\uE000${inserted.length - 1}\uE000`;
  });
  const linkColor = safeEmailColor(color);
  const html = escapeEmailHtml(marked)
    .replace(/\bhttps?:\/\/[^\s<\uE000]*[^\s<\uE000.,;:!?)\]'"]/g, (url) => link(url, linkColor))
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(MARK, (_whole, index) => {
      const [name, value] = inserted[Number(index)] || ['', ''];
      return /_url$/.test(name) && isWebUrl(value) ? link(escapeEmailHtml(value.trim()), linkColor) : escapeEmailHtml(value);
    });
  return html
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p style="margin:0 0 16px;line-height:1.55">${paragraph.replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

/** The body as plain text, for the text/plain part every provider also sends. */
export function bodyToText(text, values = {}) {
  return fillPlaceholders(text, values).replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

const clip = (value, limit) => String(value ?? '').slice(0, limit);

/**
 * One stored template over its defaults. An empty field means "use the default", so clearing a box is
 * how someone gets the original wording back; `enabled` is the only field that keeps a stored `false`.
 */
export function mergeEmailTemplate(defaults, stored) {
  const value = stored && typeof stored === 'object' ? stored : {};
  const pick = (field) => {
    const text = typeof value[field] === 'string' ? value[field] : '';
    return clip(text.trim() ? text : (defaults?.[field] ?? ''), EMAIL_TEMPLATE_LIMITS[field] || 6000);
  };
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : defaults?.enabled !== false,
    subject: pick('subject'),
    heading: pick('heading'),
    body: pick('body'),
    button_label: pick('button_label'),
  };
}

/** Every template of a definition map (`{ id: { defaults } }`) over what was stored. Unknown ids are dropped. */
export function mergeEmailTemplates(definitions, stored) {
  const value = stored && typeof stored === 'object' ? stored : {};
  return Object.fromEntries(Object.entries(definitions || {}).map(([id, definition]) => [
    id, mergeEmailTemplate(definition.defaults, value[id]),
  ]));
}

/**
 * Only what differs from the defaults, for saving: a site that never edited a template keeps following
 * improvements to the default wording.
 */
export function templateOverrides(definitions, templates) {
  const result = {};
  for (const [id, definition] of Object.entries(definitions || {})) {
    const current = templates?.[id];
    if (!current) continue;
    const defaults = mergeEmailTemplate(definition.defaults, {});
    const changed = {};
    for (const field of ['subject', 'heading', 'body', 'button_label']) {
      const text = clip(current[field], EMAIL_TEMPLATE_LIMITS[field]);
      if (text.trim() && text !== defaults[field]) changed[field] = text;
    }
    if (typeof current.enabled === 'boolean' && current.enabled !== defaults.enabled) changed.enabled = current.enabled;
    if (Object.keys(changed).length) result[id] = changed;
  }
  return result;
}

/**
 * The whole message: `{ subject, html, text }`.
 *
 * `buttonUrl` is the address the button opens (a confirmation link, an order page); it is only drawn
 * when it is an http(s) address and the template has a label for it. `extraHtml` is markup the caller
 * built and escaped itself (an order table), placed after the body.
 */
export function renderEmailTemplate(template, values = {}, {
  color = '#2271b1', footer = '', buttonUrl = '', extraHtml = '', extraText = '',
} = {}) {
  const accent = safeEmailColor(color);
  const subject = fillPlaceholders(template?.subject, values).replace(/[\r\n]+/g, ' ').trim();
  const heading = fillPlaceholders(template?.heading, values).trim();
  const buttonLabel = fillPlaceholders(template?.button_label, values).trim();
  const url = String(buttonUrl || '').trim();
  const button = buttonLabel && isWebUrl(url)
    ? `<p style="margin:24px 0"><a href="${escapeEmailHtml(url)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold">${escapeEmailHtml(buttonLabel)}</a></p>
      <p style="margin:0 0 16px;font-size:12px;color:#777;line-height:1.5">If the button does not work, copy this address into your browser:<br>${link(escapeEmailHtml(url), accent)}</p>`
    : '';
  const footerText = fillPlaceholders(footer, values).trim();
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:Helvetica,Arial,sans-serif;color:#333">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    ${heading ? `<div style="background:${accent};color:#fff;padding:24px;border-radius:6px 6px 0 0"><h1 style="margin:0;font-size:22px;line-height:1.3">${escapeEmailHtml(heading)}</h1></div>` : ''}
    <div style="background:#fff;padding:24px;border-radius:${heading ? '0 0 6px 6px' : '6px'}">
      ${bodyToHtml(template?.body, values, { color: accent })}
      ${extraHtml || ''}
      ${button}
    </div>
    ${footerText ? `<p style="text-align:center;color:#999;font-size:12px">${escapeEmailHtml(footerText)}</p>` : ''}
  </div></body></html>`;
  const text = [
    heading,
    bodyToText(template?.body, values),
    buttonLabel && isWebUrl(url) ? `${buttonLabel}: ${url}` : '',
    extraText,
    footerText,
  ].filter(Boolean).join('\n\n');
  return { subject, html, text };
}
