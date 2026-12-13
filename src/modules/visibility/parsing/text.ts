/** Small text helpers shared by the parsers. */

export const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** Single-line snippet of at most `max` characters, ending with an ellipsis when cut. */
export const truncate = (value: string, max: number): string => {
  const clean = collapseWhitespace(value);
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};

export const stripMarkdown = (value: string): string =>
  value
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes diacritics so "Café" and "Cafe" compare equal. */
export const foldDiacritics = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '');
