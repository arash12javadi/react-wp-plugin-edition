/**
 * The one HTML sanitizer for content a person wrote: pages, posts, widgets, theme blocks and anything a
 * `the_content` filter adds (`ContentRenderer`). An allow-list, like the marketplace's `safeHtml`: a tag or
 * attribute that is not named here is removed (an unknown tag keeps its text), so a browser feature added
 * tomorrow is not a way in. Parsed in an inert `<template>`, so nothing in the input runs while it is read.
 *
 * Links and media may only point at http(s), mailto/tel, this site (relative or #anchor) or, for images,
 * a raster `data:` image. Control characters and spaces are removed before the scheme is checked, because
 * browsers remove them too (`java\tscript:` is `javascript:` to a browser). SVG, MathML, forms, frames and
 * scripts are dropped with their contents. Inline styles stay unless they hold script-like CSS.
 */

/** Tags kept as they are (their attributes still filtered). */
const TAGS = new Set([
  'a', 'abbr', 'address', 'article', 'aside', 'audio', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code',
  'col', 'colgroup', 'data', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'i', 'img', 'ins', 'kbd', 'label', 'li', 'main', 'mark',
  'nav', 'ol', 'p', 'picture', 'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'section', 'small', 'source', 'span',
  'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'track', 'u', 'ul',
  'var', 'video', 'wbr', 'center', 'font',
]);

/** Tags removed together with everything inside them. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'noscript', 'noembed', 'noframes',
  'template', 'svg', 'math', 'form', 'input', 'button', 'select', 'option', 'optgroup', 'textarea', 'link', 'meta',
  'base', 'title', 'head', 'xmp', 'plaintext', 'portal', 'slot', 'dialog', 'canvas', 'param', 'listing',
]);

const GLOBAL_ATTRIBUTES = new Set(['class', 'id', 'title', 'lang', 'dir', 'role', 'style', 'hidden', 'translate']);

const TAG_ATTRIBUTES: Record<string, string[]> = {
  a: ['href', 'target', 'rel', 'name', 'hreflang', 'download'],
  img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding'],
  source: ['src', 'srcset', 'sizes', 'type', 'media', 'width', 'height'],
  video: ['src', 'poster', 'controls', 'autoplay', 'muted', 'loop', 'playsinline', 'preload', 'width', 'height'],
  audio: ['src', 'controls', 'autoplay', 'muted', 'loop', 'preload'],
  track: ['src', 'kind', 'srclang', 'label', 'default'],
  td: ['colspan', 'rowspan', 'headers', 'align', 'valign'],
  th: ['colspan', 'rowspan', 'headers', 'scope', 'abbr', 'align', 'valign'],
  tr: ['align', 'valign'],
  table: ['align', 'width', 'border', 'cellpadding', 'cellspacing'],
  col: ['span', 'width'],
  colgroup: ['span', 'width'],
  ol: ['start', 'reversed', 'type'],
  ul: ['type'],
  li: ['value'],
  blockquote: ['cite'],
  q: ['cite'],
  del: ['cite', 'datetime'],
  ins: ['cite', 'datetime'],
  time: ['datetime'],
  data: ['value'],
  details: ['open'],
  label: ['for'],
  p: ['align'],
  div: ['align'],
  h1: ['align'], h2: ['align'], h3: ['align'], h4: ['align'], h5: ['align'], h6: ['align'],
  font: ['color', 'size', 'face'],
};

const URL_ATTRIBUTES = new Set(['href', 'src', 'cite', 'poster']);
const TARGETS = new Set(['_blank', '_self', '_parent', '_top']);
const SAFE_ID = /^[A-Za-z][\w:.-]{0,99}$/;
const RASTER_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]*$/i;

/** What a browser would read: control characters and whitespace inside a URL are dropped by browsers. */
const browserView = (value: string) => value.replace(/[\u0000- \u007f-\u009f]/g, '');

/** True for a URL that cannot run script: http(s), mailto, tel, relative, an anchor or (images) a raster data: URL. */
export function isSafeContentUrl(value: string, { image = false } = {}): boolean {
  const compact = browserView(value);
  if (!compact) return true;
  if (image && RASTER_DATA.test(value.trim())) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (!scheme) return true; // relative, #anchor, ?query, //host (same scheme as the page)
  return ['http', 'https', 'mailto', 'tel'].includes(scheme[1].toLowerCase());
}

/** Inline CSS that cannot run script or load anything but http(s), relative or raster data: images. */
function isSafeStyle(value: string): boolean {
  const compact = browserView(value).toLowerCase();
  if (/expression\(|javascript:|vbscript:|behavior:|-moz-binding|@import|\\/.test(compact)) return false;
  const urls = [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].map((match) => match[2]);
  return urls.every((url) => isSafeContentUrl(url, { image: true }));
}

export interface SanitizeReport {
  /** Removed tags, with how many of each. */
  tags: Map<string, number>;
  /** `attribute on <tag>` for every attribute removed. */
  attributes: string[];
}

function cleanAttributes(element: Element, tag: string, report: SanitizeReport): void {
  const allowed = TAG_ATTRIBUTES[tag] || [];
  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    let ok = GLOBAL_ATTRIBUTES.has(name) || allowed.includes(name) || /^aria-[a-z-]+$/.test(name) || /^data-[a-z0-9_.-]+$/.test(name);
    if (ok && URL_ATTRIBUTES.has(name)) ok = isSafeContentUrl(value, { image: name === 'src' && (tag === 'img' || tag === 'source') || name === 'poster' });
    if (ok && name === 'srcset') ok = value.split(',').every((candidate) => isSafeContentUrl(candidate.trim().split(/\s+/)[0] || '', { image: true }));
    if (ok && name === 'style') ok = isSafeStyle(value);
    if (ok && (name === 'id' || name === 'name')) ok = SAFE_ID.test(value);
    if (ok && name === 'target') ok = TARGETS.has(value.trim().toLowerCase());
    if (!ok) {
      element.removeAttribute(attribute.name);
      report.attributes.push(`${name} on <${tag}>`);
    }
  }
  if (tag === 'a' && element.getAttribute('target')?.toLowerCase() === '_blank') {
    const rel = new Set((element.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
    rel.add('noopener');
    rel.add('noreferrer');
    element.setAttribute('rel', [...rel].join(' '));
  }
}

function clean(parent: ParentNode, report: SanitizeReport): void {
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
      node.remove();
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag) || element.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      report.tags.set(tag, (report.tags.get(tag) || 0) + 1);
      element.remove();
      continue;
    }
    clean(element, report);
    if (!TAGS.has(tag)) {
      report.tags.set(tag, (report.tags.get(tag) || 0) + 1);
      element.replaceWith(...element.childNodes);
      continue;
    }
    cleanAttributes(element, tag, report);
  }
}

/** Sanitizes `html` and says what was removed. */
export function sanitizeHtmlWithReport(html: string): { template: HTMLTemplateElement; report: SanitizeReport } {
  const template = document.createElement('template');
  template.innerHTML = html;
  const report: SanitizeReport = { tags: new Map(), attributes: [] };
  clean(template.content, report);
  // Serializing and parsing again must give the same tree (mutation XSS); if it does not, clean once more.
  const again = document.createElement('template');
  again.innerHTML = template.innerHTML;
  if (again.innerHTML !== template.innerHTML) {
    clean(again.content, report);
    return { template: again, report };
  }
  return { template, report };
}

export const sanitizeContentHtml = (html: string): HTMLTemplateElement => sanitizeHtmlWithReport(html).template;
