import sanitizeHtml from 'sanitize-html';

// Turns a record's description (Corteza rich text HTML, or plain text) into safe HTML
// for the proposal page. Everything goes through one allow-list: if a tag or attribute
// isn't listed here, it never reaches the page. Pictures are not allowed yet; they come
// in through [image N] markers (IM-14 job 3), never from HTML in the description.

const HTML_TAG = /<\/?[a-z][^>]*>/i;

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ['p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'blockquote', 'a', 'code'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  // Script/style contents are dropped along with the tags (sanitize-html's default nonTextTags).
  disallowedTagsMode: 'discard',
  transformTags: {
    h1: 'h2',
    a: (_tagName, attribs) => ({
      tagName: 'a',
      attribs: {
        ...(attribs.href ? { href: attribs.href } : {}),
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      },
    }),
  },
  // Corteza's editor leaves empty <p></p> / <p><br></p> lines; drop them.
  exclusiveFilter: (frame) => frame.tag === 'p' && !frame.text.trim() && !frame.mediaChildren?.length,
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// A picture marker on its own line, e.g. "[image 2]" (see insertPictures below).
const PICTURE_MARKER_LINE = /^\[image\s+\d{1,2}\]$/i;

const BULLET = /^[-*•●]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;

/** Plain text -> simple HTML. A short line standing on its own (blank line or start above,
 *  text right below, no closing punctuation) becomes a heading; "- " / "* " / "• " lines
 *  become a bullet list; "1. " lines a numbered list; everything else a paragraph. */
export function plainTextToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  const openList = (kind: 'ul' | 'ol') => {
    if (list !== kind) {
      closeList();
      out.push(`<${kind}>`);
      list = kind;
    }
  };

  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return closeList();
    const b = BULLET.exec(t);
    if (b) {
      openList('ul');
      out.push(`<li>${escapeHtml(b[1])}</li>`);
      return;
    }
    const n = NUMBERED.exec(t);
    if (n) {
      openList('ol');
      out.push(`<li>${escapeHtml(n[1])}</li>`);
      return;
    }
    closeList();
    const prevBlank = i === 0 || !lines[i - 1].trim();
    const next = (lines[i + 1] ?? '').trim();
    const isHeading = prevBlank && next !== '' && t.length <= 60 && !/[.!?:,;…]$/.test(t) && !PICTURE_MARKER_LINE.test(t);
    out.push(isHeading ? `<h3>${escapeHtml(t)}</h3>` : `<p>${escapeHtml(t)}</p>`);
  });
  closeList();
  return out.join('');
}

/** A description, HTML or plain text, as safe HTML. Empty string when there's nothing to show. */
export function renderRichText(input: string | null | undefined): string {
  if (!input || !input.trim()) return '';
  const html = HTML_TAG.test(input) ? input : plainTextToHtml(input);
  return sanitizeHtml(html, OPTIONS).trim();
}

/** Puts a proposal's pictures into its already-cleaned description HTML (IM-14 job 3).
 *  A marker on its own line, "[image N]", becomes picture N (Attachments, upload order),
 *  served by /api/item-image/<itemId>/<N>. Markers for pictures that don't exist are dropped;
 *  pictures no marker asked for are shown in a small gallery at the end, so none get lost.
 *  Runs AFTER renderRichText, so the only <img> tags on the page are the ones built here,
 *  from a digits-only item ID and a number. */
export function insertPictures(html: string, itemId: string | null | undefined, count: number): string {
  if (!itemId || !/^\d{1,20}$/.test(itemId)) return html;
  const total = Math.max(0, Math.min(Math.floor(count) || 0, 50));
  const used = new Set<number>();
  const figure = (n: number) =>
    `<figure data-picture="${n}"><img src="/api/item-image/${itemId}/${n}" alt="Picture ${n}" loading="lazy" decoding="async"></figure>`;

  // The marker as a whole block: <p>[image 2]</p>, or <h3>…</h3> if an editor made it a heading.
  let out = html.replace(/<(p|h[2-4])>\s*\[image\s+(\d{1,2})\]\s*<\/\1>/gi, (_m, _tag, num: string) => {
    const n = Number(num);
    if (n < 1 || n > total) return '';
    used.add(n);
    return figure(n);
  });
  // Any marker left inside running text is removed rather than shown as "[image 2]".
  out = out.replace(/\[image\s+\d{1,2}\]/gi, '');

  const rest: number[] = [];
  for (let n = 1; n <= total; n++) if (!used.has(n)) rest.push(n);
  if (rest.length) out += `<div data-gallery>${rest.map(figure).join('')}</div>`;
  return out;
}

/** A proposal's description as the proposal page shows it: cleaned rich text with its pictures
 *  put in place. Used by the proposal page and the proposal side panel's /api/item-panel route,
 *  so both show the same thing. */
export function proposalDescriptionHtml(plainSummary: string | null | undefined, itemId: string | null | undefined, pictureCount: number): string {
  return insertPictures(renderRichText(plainSummary), itemId, pictureCount);
}
