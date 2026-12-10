import { applyFilters } from '../core/hooks';

const blockElements = 'address,article,aside,blockquote,br,caption,dd,div,dl,dt,figcaption,figure,footer,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,td,th,tr,ul';

/**
 * DOMParser documents are inert. Assigning to innerHTML on a createElement('div') is not:
 * the browser starts loading <img> elements immediately, so <img src=x onerror=...> in post
 * content would run script while an excerpt was being generated.
 */
const stripHtml = (html: string): string => {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  // textContent joins "<h1>Title</h1><p>Text</p>" into "TitleText": space out blocks, not inline tags.
  parsed.body.querySelectorAll(blockElements).forEach((element) => {
    element.before(' ');
    element.after(' ');
  });
  return (parsed.body.textContent || '').replace(/\s+/g, ' ').trim();
};

export const defaultExcerptLength = 55;

export type ExcerptUnit = 'words' | 'characters';

/**
 * Plain-text excerpt of at most `length` words or characters. Slicing raw HTML instead would
 * cut mid-tag. A character excerpt backs off to the last whole word when there is one.
 */
export const makeExcerpt = (html: string, requestedLength: number = defaultExcerptLength, unit: ExcerptUnit = 'words'): string => {
  const text = stripHtml(html);
  if (!text) return '';
  // WordPress's excerpt_length and excerpt_more filters.
  const length = applyFilters<number>('rwp_excerpt_length', requestedLength);
  const more = applyFilters<string>('rwp_excerpt_more', '…');
  if (unit === 'characters') {
    if (text.length <= length) return text;
    const cut = text.slice(0, length);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.–—-]+$/, '')}${more}`;
  }
  const parts = text.split(' ');
  return parts.length <= length ? text : `${parts.slice(0, length).join(' ')}${more}`;
};

export const resolveExcerpt = (
  page: { excerpt?: string | null; content?: string | null },
  length: number = defaultExcerptLength,
  unit: ExcerptUnit = 'words',
): string => page.excerpt?.trim() || makeExcerpt(page.content || '', length, unit);
