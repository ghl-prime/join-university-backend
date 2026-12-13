import sanitizeHtml from 'sanitize-html';

/**
 * Rich-text bodies (blog posts) are rendered as HTML on the public site, so they are cleaned on the way in:
 * formatting, links, images, tables and YouTube embeds stay; scripts, forms, event handlers and inline styles go.
 * Same policy as the source backend, plus YouTube iframes (the live WordPress posts embed videos).
 */
const OWN_SITE = /^https?:\/\/(www\.)?londonlanguageclub\.co\.uk/i;

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'br',
    'hr',
    'blockquote',
    'pre',
    'code',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'sub',
    'sup',
    'mark',
    'small',
    'span',
    'ul',
    'ol',
    'li',
    'dl',
    'dt',
    'dd',
    'a',
    'img',
    'figure',
    'figcaption',
    'iframe',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'div',
    'section',
    'aside',
    'details',
    'summary',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    ol: ['start', 'type'],
    '*': ['id', 'class'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowedIframeHostnames: ['www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com'],
  allowProtocolRelative: false,
  transformTags: {
    // The page title is the only <h1>.
    h1: 'h2',
    a: (tagName, attribs) => {
      const link = attribs.href ?? '';
      const external = /^https?:\/\//i.test(link) && !OWN_SITE.test(link);
      return {
        tagName,
        attribs: external ? { ...attribs, target: '_blank', rel: 'noopener noreferrer' } : attribs,
      };
    },
  },
};

export const sanitizeRichText = (html: string): string => sanitizeHtml(html || '', OPTIONS).trim();

export const plainText = (html: string): string =>
  sanitizeHtml(html || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();

/** Reading time at ~220 words a minute. */
export const readingMinutesOf = (html: string): number => {
  const words = plainText(html).split(' ').filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
};
