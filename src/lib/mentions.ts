// @Name mentions in comment text. Pure string helpers, used by both the browser and the server.
// Names are public handles: letters, digits, dot, underscore and hyphen only.

export const MAX_MENTIONS = 20;

const NAME_CHAR = 'A-Za-z0-9_\\-';

export interface MentionPart {
  text: string;
  mention: boolean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches @Name for any of `names`, as a whole name: not inside an email address, and not as
 *  the start of a longer name ("@sam" doesn't match "@samuel" or "@sam.b"). */
function mentionRe(names: string[]): RegExp | null {
  if (!names.length) return null;
  const longestFirst = [...names].sort((a, b) => b.length - a.length).map(escapeRe);
  return new RegExp(`(?<![${NAME_CHAR}.@])@(?:${longestFirst.join('|')})(?![${NAME_CHAR}])(?!\\.[${NAME_CHAR}])`, 'g');
}

export function isMentioned(text: string, name: string): boolean {
  return mentionRe([name])!.test(text);
}

/** The text cut into plain pieces and @Name pieces, for highlighting. */
export function splitMentions(text: string, names: string[]): MentionPart[] {
  const re = mentionRe(names);
  if (!re) return [{ text, mention: false }];
  const parts: MentionPart[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), mention: false });
    parts.push({ text: m[0], mention: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), mention: false });
  return parts;
}

/** The "@abc" being typed just before the cursor, or null if there isn't one. */
export function mentionQuery(text: string, cursor: number): { start: number; query: string } | null {
  const m = /(^|[\s(])@([A-Za-z0-9._-]{0,64})$/.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[2].length - 1, query: m[2] } : null;
}
