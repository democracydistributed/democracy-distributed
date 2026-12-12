import { findAllRecords, type FoundRecord, type WriteIdentity } from '@/lib/corteza-write';

// Shared by the comments routes (src/app/api/comments). Server-only.

export const COMMENTS_MODULE_ID = '401617831382810625';
export const MAX_COMMENT = 5000;

// The Comments module's links to the thing being talked about. A comment has exactly one.
// (parent_comment is not a target: it is for replies. related_to is a text field, left alone.)
const TARGET_FIELDS = ['related_suggestion', 'related_item', 'related_project', 'related_job', 'related_treasury'];

/** True if these values link the comment to exactly one thing. Checked before every save. */
export function hasOneTarget(values: Record<string, string>): boolean {
  return TARGET_FIELDS.filter((f) => !!values[f] && values[f] !== '0').length === 1;
}

/** All comments on one suggestion, oldest first. `suggestionId` must already be validated as digits. */
export function findSuggestionComments(identity: WriteIdentity, suggestionId: string): Promise<FoundRecord[]> {
  return findAllRecords(identity, COMMENTS_MODULE_ID, `related_suggestion='${suggestionId}'`, 'createdAt ASC');
}

// How many suggestions to ask about in one search, to keep the query a sensible length.
const COUNT_BATCH = 50;

/** Comment counts for a list of suggestions: one search per 50, not one per suggestion. */
export async function countComments(identity: WriteIdentity, suggestionIds: string[]): Promise<Map<string, number>> {
  const batches: string[][] = [];
  for (let i = 0; i < suggestionIds.length; i += COUNT_BATCH) batches.push(suggestionIds.slice(i, i + COUNT_BATCH));
  const found = await Promise.all(
    batches.map((ids) => findAllRecords(identity, COMMENTS_MODULE_ID, ids.map((id) => `related_suggestion='${id}'`).join(' OR '))),
  );
  const counts = new Map<string, number>();
  for (const c of found.flat()) counts.set(c.values.related_suggestion, (counts.get(c.values.related_suggestion) ?? 0) + 1);
  return counts;
}

/** The comment text from a request body, or an error message to show. */
export function parseCommentText(raw: unknown): { text: string } | { error: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { error: 'Please write a comment first.' };
  if (text.length > MAX_COMMENT) return { error: `Please keep it under ${MAX_COMMENT} characters.` };
  return { text };
}
