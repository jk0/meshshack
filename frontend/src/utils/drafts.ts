/**
 * Unsent message text per conversation, kept in localStorage so a half-typed
 * message survives switching conversations and reloading the page.
 */

const DRAFTS_KEY = 'remoteterm-drafts';
/** Oldest drafts are dropped past this many conversations. */
const MAX_DRAFTS = 50;

type Drafts = Record<string, string>;

function readAll(): Drafts {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Drafts) : {};
  } catch {
    return {};
  }
}

export function loadDraft(key: string | undefined): string {
  if (!key) return '';
  const value = readAll()[key];
  return typeof value === 'string' ? value : '';
}

export function saveDraft(key: string | undefined, text: string): void {
  if (!key) return;
  const drafts = readAll();
  if ((drafts[key] ?? '') === text) return;
  // Re-inserting moves the key to the end, so insertion order is recency.
  delete drafts[key];
  if (text.trim()) drafts[key] = text;
  const keys = Object.keys(drafts);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DRAFTS))) delete drafts[old];
  try {
    if (Object.keys(drafts).length === 0) localStorage.removeItem(DRAFTS_KEY);
    else localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Storage full or blocked: the draft lives only in the input.
  }
}
