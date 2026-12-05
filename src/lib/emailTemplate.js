/**
 * Editable email templates: one renderer for every email an owner, a client or a seller can reword.
 *
 * Plain JavaScript, like `scriptSanitizer.js`, because three places import it as it is: the core server
 * (`server/accountEmails.mjs`), plugin servers (`plugins/<id>/server*.mjs`, which `npm start` runs without
 * a build) and the browser, whose editors preview a template with the very function that will send it.
 *
 * A template is plain text or the Classic Editor's HTML, or (layout "custom") a complete HTML email sent as written. Only a small, safe set of tags is kept (see `bodyToHtml`):
 * other tags are shown as text, and scripts, event handlers and most styles never reach an inbox. A text box
 * cannot break an email's layout or smuggle markup into a customer's inbox:
 *
 *   - `{placeholder}` is replaced by a value (`{site_title}`, `{order_number}` …). An unknown name is left
 *     exactly as typed, so a typo is visible in the preview instead of silently vanishing.
 *   - A blank line starts a new paragraph; a single line break stays a line break.
 *   - `**text**` is bold; the Classic Editor's formatting (headings, lists, links, images, tables…) works too.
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
export const EMAIL_TEMPLATE_LIMITS = Object.freeze({ subject: 200, heading: 200, body: 6000, button_label: 80, custom_body: 60000 });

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

// The only tags a template may use (the Classic Editor's output plus <br> and <hr>). Any other tag is shown as
// text, and of the attributes only a link's href, an image's src/alt/width and a few safe colour/alignment
// styles are kept: the rest (class, id, on…, target, …) is dropped.
const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'mark', 'kbd', 'code', 'small', 'span', 'a']);
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'thead', 'tbody', 'tr', 'td', 'th']);
const httpsUrl = (value) => /^https:\/\/[^\s"'<>]+$/i.test(String(value || '').trim());
const TAG = /<(\/?)([a-z][a-z0-9]*)((?:\s[^<>]*)?)>/gi;
const ATTRIBUTE = /([a-z][a-z0-9-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/gi;
// A tag is swapped for this private-use marker while the text is formatted, then drawn from `tokens`.
const TOKEN = /(\d+)/g;

const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*[\d.]+\s*)?\))$/i;

const decodeEntities = (text) => String(text ?? '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#0*39;/g, "'").replace(/&amp;/g, '&');

function attributesOf(raw) {
  const result = {};
  String(raw || '').replace(ATTRIBUTE, (_whole, key, double, single, bare) => {
    result[key.toLowerCase()] = decodeEntities(double ?? single ?? bare ?? '');
    return '';
  });
  return result;
}

/** The safe parts of an inline style: colours, text alignment and a width. */
function safeStyle(style) {
  const result = {};
  for (const declaration of String(style || '').split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const name = declaration.slice(0, at).trim().toLowerCase();
    const value = declaration.slice(at + 1).trim();
    if ((name === 'color' || name === 'background-color') && COLOR.test(value)) result[name] = value;
    else if (name === 'text-align' && /^(left|center|right|justify)$/i.test(value)) result[name] = value.toLowerCase();
    else if (name === 'width' && /^\d{1,3}(\.\d+)?(%|px)$/i.test(value)) result[name] = value;
  }
  return result;
}

const css = (parts) => parts.filter(Boolean).join(';');
const HEADING_SIZE = { h1: 24, h2: 20, h3: 17, h4: 15, h5: 14, h6: 13 };

/**
 * Body text to HTML. The template is either plain text (`**bold**`, blank lines, bare https:// links) or the
 * Classic Editor's HTML. Tags are replaced by markers first, and values go in escaped last, so formatting
 * applies to the template's words only and a value can never add markup.
 */
export function bodyToHtml(text, values = {}, { color = '#2271b1' } = {}) {
  const inserted = [];
  const tokens = [];
  const stack = [];
  const linkColor = safeEmailColor(color);
  const token = (entry) => { tokens.push(entry); return `${tokens.length - 1}`; };
  const closeTop = () => {
    const tag = stack.pop();
    return token({ html: `</${tag}>`, block: BLOCK_TAGS.has(tag), delta: BLOCK_TAGS.has(tag) ? -1 : 0, anchor: tag === 'a' ? -1 : 0 });
  };
  const hrefOf = (raw) => {
    const value = String(raw || '').trim();
    const marker = /^(\d+)$/.exec(value);
    if (marker) {
      const [name, inner] = inserted[Number(marker[1])] || ['', ''];
      return /_url$/.test(name) && isWebUrl(inner) ? inner.trim() : '';
    }
    return isWebUrl(value) || /^mailto:[^\s"'<>]+$/i.test(value) ? value : '';
  };

  const marked = String(text ?? '').replace(/[]/g, '').replace(PLACEHOLDER, (match, name) => {
    if (!has(values, name)) return match;
    inserted.push([name, String(values[name])]);
    return `${inserted.length - 1}`;
  });
  const tagged = marked.replace(TAG, (whole, slash, rawName, rawAttributes) => {
    const tag = rawName.toLowerCase();
    const attrs = attributesOf(rawAttributes);
    if (tag === 'br') return slash ? '' : token({ html: '<br>', block: false, delta: 0, anchor: 0 });
    if (tag === 'hr') return slash ? '' : token({ html: '<hr style="border:0;border-top:1px solid #ddd;margin:20px 0">', block: true, delta: 0, anchor: 0 });
    if (tag === 'img') {
      const src = String(attrs.src || '').trim();
      if (slash || !httpsUrl(src)) return whole;
      const style = safeStyle(attrs.style);
      const rawWidth = style.width || (/^\d{1,3}$/.test(attrs.width || '') ? `${attrs.width}px` : '');
      const width = /%$/.test(rawWidth) ? `${Math.min(parseFloat(rawWidth), 100)}%` : (rawWidth ? `${Math.min(parseFloat(rawWidth), 560)}px` : '');
      const margin = { left: '0 auto 16px 0', right: '0 0 16px auto' }[attrs['data-align']] || '0 auto 16px';
      return token({
        html: `<img src="${escapeEmailHtml(src)}" alt="${escapeEmailHtml(attrs.alt || '')}" style="${css(['display:block', `margin:${margin}`, width && `width:${width}`, 'max-width:100%', 'height:auto', 'border:0'])}">`,
        block: false, delta: 0, anchor: 0,
      });
    }
    if (!INLINE_TAGS.has(tag) && !BLOCK_TAGS.has(tag)) return whole;
    if (slash) {
      const at = stack.lastIndexOf(tag);
      if (at < 0) return '';
      let out = '';
      while (stack.length > at) out += closeTop();
      return out;
    }
    const style = safeStyle(attrs.style);
    const block = BLOCK_TAGS.has(tag);
    const nested = stack.includes('li') || stack.includes('blockquote');
    let html;
    if (tag === 'a') {
      const href = hrefOf(attrs.href);
      if (!href || stack.includes('a')) return whole;
      html = `<a href="${escapeEmailHtml(href)}" style="color:${linkColor}">`;
    } else {
      const align = style['text-align'] ? `text-align:${style['text-align']}` : '';
      const styles = {
        p: css([`margin:0 0 ${nested ? 6 : 16}px`, 'line-height:1.55', align]),
        ul: 'margin:0 0 16px;padding-left:22px;line-height:1.55',
        ol: 'margin:0 0 16px;padding-left:22px;line-height:1.55',
        li: 'margin:0 0 6px',
        blockquote: `margin:0 0 16px;padding:8px 16px;border-left:4px solid ${linkColor};background:#f7f7f7;line-height:1.55`,
        pre: 'margin:0 0 16px;padding:12px;background:#f4f4f5;font-family:Consolas,monospace;font-size:13px;white-space:pre-wrap',
        table: 'border-collapse:collapse;width:100%;margin:0 0 16px',
        td: 'border:1px solid #ddd;padding:6px 8px;vertical-align:top',
        th: 'border:1px solid #ddd;padding:6px 8px;background:#f7f7f7;text-align:left',
        code: 'font-family:Consolas,monospace;background:#f4f4f5;padding:1px 4px;border-radius:3px',
        kbd: 'font-family:Consolas,monospace;border:1px solid #ccc;border-radius:3px;padding:0 4px',
        mark: `background:${style['background-color'] || '#fef08a'}`,
        span: css([style.color && `color:${style.color}`, style['background-color'] && `background-color:${style['background-color']}`]),
        small: 'font-size:85%',
      };
      const own = HEADING_SIZE[tag]
        ? css([`margin:0 0 12px;font-size:${HEADING_SIZE[tag]}px;line-height:1.3`, align])
        : styles[tag] || '';
      html = `<${tag}${own ? ` style="${own}"` : ''}>`;
    }
    stack.push(tag);
    return token({ html, block, delta: block ? 1 : 0, anchor: tag === 'a' ? 1 : 0 });
  });
  let rest = '';
  while (stack.length) rest += closeTop();

  const valueHtml = (index, inAnchor) => {
    const [name, value] = inserted[Number(index)] || ['', ''];
    return !inAnchor && /_url$/.test(name) && isWebUrl(value) ? link(escapeEmailHtml(value.trim()), linkColor) : escapeEmailHtml(value);
  };
  const formatText = (part, inAnchor) => {
    let html = escapeEmailHtml(decodeEntities(part));
    if (!inAnchor) {
      html = html.replace(/\bhttps?:\/\/[^\s<]*[^\s<.,;:!?)\]'"]/g, (url) => link(url, linkColor));
    }
    return html
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(MARK, (_whole, index) => valueHtml(index, inAnchor));
  };

  // Walk text and tags in order: inline pieces build up a run, a block tag ends it. Text outside any
  // block (plain-text templates) becomes paragraphs; text inside a block stays in it.
  const output = [];
  let run = '';
  let anchors = 0;
  let containers = 0;
  const flush = () => {
    if (containers > 0) {
      if (run.trim()) output.push(run.trim().replace(/\n/g, '<br>'));
    } else {
      for (const paragraph of run.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean)) {
        output.push(`<p style="margin:0 0 16px;line-height:1.55">${paragraph.replace(/\n/g, '<br>')}</p>`);
      }
    }
    run = '';
  };
  (tagged + rest).split(TOKEN).forEach((part, index) => {
    if (index % 2 === 0) {
      run += formatText(part, anchors > 0);
      return;
    }
    const entry = tokens[Number(part)];
    anchors += entry.anchor;
    if (!entry.block) {
      run += entry.html;
      return;
    }
    flush();
    output.push(entry.html);
    containers += entry.delta;
  });
  flush();
  return output.join('\n');
}

/** The body as plain text, for the text/plain part every provider also sends. */
export function bodyToText(text, values = {}) {
  const stripped = String(text ?? '')
    .replace(/<a\b[^<>]*?\shref\s*=\s*["']([^"'<>]*)["'][^<>]*>([\s\S]*?)<\/a\s*>/gi, (_whole, href, label) => {
      const words = label.replace(/<[^<>]*>/g, '').trim();
      return !words || words === href.trim() ? href : `${words} (${href})`;
    })
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|h[1-6]|ul|ol|blockquote|pre|table)\s*>/gi, '\n\n')
    .replace(/<\/\s*(tr)\s*>/gi, '\n')
    .replace(/<\/\s*(td|th)\s*>/gi, '\t')
    .replace(/<\s*li\b[^<>]*>/gi, '\n- ')
    .replace(/<\s*hr\b[^<>]*>/gi, '\n\n')
    .replace(/<\/?\s*(p|h[1-6]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|td|th|strong|b|em|i|u|s|sub|sup|mark|kbd|code|small|span|img)\b[^<>]*>/gi, '');
  return fillPlaceholders(decodeEntities(stripped), values).replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The site's email logo from the stored account-email settings (the `rwp_account_emails` option, a JSON string
 * or an object): `{ url, width }`, or null when none is set. Only an https:// address counts.
 */
export function emailLogoFrom(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { value = null; }
  }
  const url = String(value?.logo_url || '').trim();
  return httpsUrl(url) ? { url, width: Math.min(400, Math.max(40, Math.round(Number(value.logo_width)) || 160)) } : null;
}

/** The white band with the logo above an email's heading; '' without a usable https:// logo. */
export function emailLogoHtml(logo, alt = '') {
  const url = String(logo?.url || '').trim();
  if (!httpsUrl(url)) return '';
  const width = Math.min(400, Math.max(40, Number(logo?.width) || 160));
  return `<div style="background:#fff;padding:20px 24px;text-align:center;border-radius:6px 6px 0 0"><img src="${escapeEmailHtml(url)}" alt="${escapeEmailHtml(alt)}" width="${width}" style="display:inline-block;max-width:100%;height:auto;border:0"></div>`;
}

// -- Custom full-HTML layout ---------------------------------------------------------------------------
// A template can be switched to "custom": its body is then the whole email, written as HTML by the owner,
// and is sent as written (after placeholders are filled and the sanitizer below has run). Nothing of the
// standard wrapper (header bar, logo, button, footer) is added.

// Layout and typography tags an email client understands. Anything else (script, iframe, form controls, svg,
// <link>, <base> …) is removed: scripts never run in mail, and a tag that does nothing there only invites abuse.
const CUSTOM_TAGS = new Set([
  'html', 'head', 'body', 'title', 'meta', 'style', 'div', 'span', 'section', 'article', 'header', 'footer', 'main', 'nav', 'center',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'a', 'img', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'big', 'sub', 'sup', 'mark', 'kbd', 'code', 'pre',
  'blockquote', 'font', 'figure', 'figcaption', 'address', 'abbr', 'cite', 'dl', 'dt', 'dd',
]);
const CUSTOM_VOID = new Set(['br', 'hr', 'img', 'meta', 'col']);
const REMOVED_WITH_CONTENT = /<(script|iframe|object|embed|applet|noscript|template|svg|math|frameset|frame)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const ANY_TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;

/** CSS that cannot run script or fetch anything but an https image: no expression(), @import, escapes or other schemes. */
function safeCss(css, block = false) {
  const text = String(css ?? '');
  if (/expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding|@import|\\/i.test(text) || (!block && /[<>]/.test(text))) return false;
  for (const match of text.matchAll(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi)) {
    if (!httpsUrl(match[2])) return false;
  }
  return !/url\(/i.test(text.replace(/url\(\s*(['"]?)[^)'"]*\1\s*\)/gi, ''));
}

/**
 * Makes owner-written email HTML safe to send. Tags are rebuilt from a list, attributes are rebuilt one by
 * one: event handlers and unknown schemes are dropped, links must be http(s)/mailto/tel, images and CSS
 * `url()` must be https. Layout, inline CSS (background-image, padding, border-radius, gradients …) and
 * <style> blocks are kept, so a designed email survives untouched.
 */
export function sanitizeEmailHtml(input) {
  // eslint-disable-next-line no-control-regex
  const html = String(input ?? '').replace(/\u0000/g, '').replace(REMOVED_WITH_CONTENT, '');
  return html
    .replace(ANY_TAG, (_whole, slash, rawName, rawAttributes) => {
      const name = rawName.toLowerCase();
      if (!CUSTOM_TAGS.has(name)) return '';
      if (slash) return CUSTOM_VOID.has(name) ? '' : `</${name}>`;
      const attributes = [];
      for (const [key, value] of Object.entries(attributesOf(rawAttributes))) {
        if (!/^[a-z][a-z0-9:_-]*$/.test(key) || key.startsWith('on') || key === 'srcdoc' || key === 'http-equiv' || key === 'formaction') continue;
        // eslint-disable-next-line no-control-regex
        const bare = value.replace(/[\u0000- ]/g, '');
        if (key === 'href' && !/^(https?:|mailto:|tel:|#)/i.test(bare)) continue;
        if ((key === 'src' || key === 'background' || key === 'poster') && !httpsUrl(value)) continue;
        if (key === 'style' && !safeCss(value)) continue;
        attributes.push(` ${key}="${escapeEmailHtml(value)}"`);
      }
      return `<${name}${attributes.join('')}>`;
    })
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (whole, css) => (safeCss(css, true) ? whole : ''));
}

/** Readable text for the text/plain part of a custom email. */
export function htmlToText(html) {
  const stripped = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<a\b[^<>]*?\shref\s*=\s*["']([^"'<>]*)["'][^<>]*>([\s\S]*?)<\/a\s*>/gi, (_whole, href, label) => {
      const words = label.replace(/<[^<>]*>/g, '').trim();
      return !words || words === href.trim() ? href : `${words} (${href})`;
    })
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li\b[^<>]*>/gi, '\n- ')
    .replace(/<\/\s*(p|div|h[1-6]|ul|ol|li|table|tr|section|article|header|footer|blockquote|pre|center)\s*>/gi, '\n')
    .replace(/<\/\s*(td|th)\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, '');
  return decodeEntities(stripped).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The whole message for a template in custom layout: `{ subject, html, text }`. Placeholders are filled with
 * escaped values (`{logo_url}` is the site's email logo, `{details}` is where the email's own block goes: the
 * licence key, an order table; without it the block is added at the end), then the HTML is sanitized.
 */
export function renderCustomEmail(template, values = {}, { extraHtml = '', logo = null } = {}) {
  const logoOk = httpsUrl(logo?.url);
  const all = {
    ...values,
    logo_url: logoOk ? String(logo.url).trim() : '',
    logo_width: logoOk ? String(Math.min(400, Math.max(40, Number(logo?.width) || 160))) : '',
  };
  const subject = fillPlaceholders(template?.subject, all).replace(/[\r\n]+/g, ' ').trim();
  const block = String(extraHtml || '');
  let usedDetails = false;
  let source = String(template?.body ?? '').replace(PLACEHOLDER, (match, name) => {
    if (name === 'details') {
      usedDetails = true;
      return block;
    }
    return has(all, name) ? escapeEmailHtml(all[name]) : match;
  });
  if (block && !usedDetails) {
    const end = source.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i);
    source = end >= 0 ? `${source.slice(0, end)}${block}${source.slice(end)}` : `${source}${block}`;
  }
  let html = sanitizeEmailHtml(source);
  if (!/<html[\s>]/i.test(html)) html = `<html><body style="margin:0">${html}</body></html>`;
  if (!/^\s*<!doctype/i.test(html)) html = `<!doctype html>${html}`;
  return { subject, html, text: htmlToText(html) };
}

const clip = (value, limit) => String(value ?? '').slice(0, limit);

/**
 * One stored template over its defaults. An empty field means "use the default", so clearing a box is
 * how someone gets the original wording back; `enabled` is the only field that keeps a stored `false`.
 */
export function mergeEmailTemplate(defaults, stored) {
  const value = stored && typeof stored === 'object' ? stored : {};
  const layout = value.layout === 'custom' ? 'custom' : 'standard';
  const pick = (field) => {
    const text = typeof value[field] === 'string' ? value[field] : '';
    const limit = field === 'body' && layout === 'custom' ? EMAIL_TEMPLATE_LIMITS.custom_body : (EMAIL_TEMPLATE_LIMITS[field] || 6000);
    return clip(text.trim() ? text : (defaults?.[field] ?? ''), limit);
  };
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : defaults?.enabled !== false,
    layout,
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
    const custom = current.layout === 'custom';
    if (custom) changed.layout = 'custom';
    for (const field of ['subject', 'heading', 'body', 'button_label']) {
      const text = clip(current[field], field === 'body' && custom ? EMAIL_TEMPLATE_LIMITS.custom_body : EMAIL_TEMPLATE_LIMITS[field]);
      if (text.trim() && text !== defaults[field]) changed[field] = text;
    }
    if (typeof current.enabled === 'boolean' && current.enabled !== defaults.enabled) changed.enabled = current.enabled;
    if (Object.keys(changed).length) result[id] = changed;
  }
  return result;
}

/**
 * The button a custom-layout email gets when its HTML never uses the link it exists to deliver.
 *
 * A custom layout is sent as written, so one that leaves out `{confirm_url}` (or `{reset_url}`, or any
 * placeholder whose value is `buttonUrl`) would reach the inbox without a way to confirm the account or
 * reset the password: the email would look right and do nothing. The button and the plain address are
 * added where `{details}` is, or at the end. A template that uses the link anywhere is left alone.
 */
function missingLinkHtml(template, values, buttonUrl, color) {
  const url = String(buttonUrl || '').trim();
  if (!isWebUrl(url)) return '';
  const source = `${template?.subject ?? ''}
${template?.body ?? ''}`;
  if (source.includes(url)) return '';
  const linked = Object.keys(values || {}).some((name) => String(values[name] ?? '').trim() === url && source.includes(`{${name}}`));
  if (linked) return '';
  const accent = safeEmailColor(color);
  const label = fillPlaceholders(template?.button_label, values).trim() || 'Open the link';
  const href = escapeEmailHtml(url);
  return `<div style="max-width:600px;margin:0 auto;padding:0 24px 24px;font-family:Helvetica,Arial,sans-serif;text-align:center">
  <p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold">${escapeEmailHtml(label)}</a></p>
  <p style="margin:0 0 16px;font-size:12px;color:#777777;line-height:1.5">If the button does not work, copy this address into your browser:<br>${link(href, accent)}</p>
</div>`;
}

/**
 * The whole message: `{ subject, html, text }`.
 *
 * `buttonUrl` is the address the button opens (a confirmation link, an order page); it is only drawn
 * when it is an http(s) address and the template has a label for it. `extraHtml` is markup the caller
 * built and escaped itself (an order table), placed after the body.
 */
export function renderEmailTemplate(template, values = {}, {
  color = '#2271b1', footer = '', buttonUrl = '', extraHtml = '', extraText = '', logo = null,
} = {}) {
  if (template?.layout === 'custom') {
    return renderCustomEmail(template, values, { extraHtml: `${extraHtml || ''}${missingLinkHtml(template, values, buttonUrl, color)}`, logo });
  }
  const accent = safeEmailColor(color);
  const subject = fillPlaceholders(template?.subject, values).replace(/[\r\n]+/g, ' ').trim();
  const heading = fillPlaceholders(template?.heading, values).trim();
  const buttonLabel = fillPlaceholders(template?.button_label, values).trim();
  const url = String(buttonUrl || '').trim();
  const button = buttonLabel && isWebUrl(url)
    ? `<p style="margin:24px 0"><a href="${escapeEmailHtml(url)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold">${escapeEmailHtml(buttonLabel)}</a></p>
      <p style="margin:0 0 16px;font-size:12px;color:#777;line-height:1.5">If the button does not work, copy this address into your browser:<br>${link(escapeEmailHtml(url), accent)}</p>`
    : '';
  const logoBar = emailLogoHtml(logo, fillPlaceholders(logo?.alt, values));
  const footerText = fillPlaceholders(footer, values).trim();
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:Helvetica,Arial,sans-serif;color:#333">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    ${logoBar}
    ${heading ? `<div style="background:${accent};color:#fff;padding:24px;border-radius:${logoBar ? '0' : '6px 6px 0 0'}"><h1 style="margin:0;font-size:22px;line-height:1.3">${escapeEmailHtml(heading)}</h1></div>` : ''}
    <div style="background:#fff;padding:24px;border-radius:${heading || logoBar ? '0 0 6px 6px' : '6px'}">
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
