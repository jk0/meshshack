import { api } from '../api';
import { isOffline } from '../stores/offlineStore';
import type { Channel, Contact } from '../types';
import { getStateKey, type ConversationTimes } from './conversationState';
import { MESSAGE_PAGE_SIZE } from './messagePage';

/**
 * Keeps copies on this device for reading offline. The service worker
 * (public/sw.js) saves what passes through it; this asks for what would
 * otherwise be missing: the app's own files, loaded before the worker took
 * over, and conversations not opened here lately.
 */

const RECENT_CONVERSATIONS = 10;
const MAX_CONVERSATIONS = 25;
const REFRESH_MS = 15 * 60_000;

let lastRun = 0;

/** Favorites first, then the most recent others. Muted channels are skipped. */
export function pickConversations(
  channels: Channel[],
  contacts: Contact[],
  times: ConversationTimes
): { type: 'CHAN' | 'PRIV'; key: string }[] {
  const all = [
    ...channels
      .filter((c) => !c.muted)
      .map((c) => ({
        type: 'CHAN' as const,
        key: c.key,
        favorite: !!c.favorite,
        at: times[getStateKey('channel', c.key)] ?? 0,
      })),
    ...contacts.map((c) => ({
      type: 'PRIV' as const,
      key: c.public_key,
      favorite: !!c.favorite,
      at: times[getStateKey('contact', c.public_key)] ?? 0,
    })),
  ]
    .filter((c) => c.at > 0)
    .sort((a, b) => b.at - a.at);
  const recent = all.filter((c) => !c.favorite).slice(0, RECENT_CONVERSATIONS);
  return [...all.filter((c) => c.favorite), ...recent]
    .slice(0, MAX_CONVERSATIONS)
    .map(({ type, key }) => ({ type, key }));
}

async function saveAppFiles(): Promise<void> {
  const files = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(new URL('./assets/', document.baseURI).href));
  for (const file of new Set(files)) await fetch(file);
}

export async function refreshOfflineCopies(
  channels: Channel[],
  contacts: Contact[],
  times: ConversationTimes
): Promise<void> {
  // No worker in control means nothing would be saved.
  if (!navigator.serviceWorker?.controller || isOffline()) return;
  if (Date.now() - lastRun < REFRESH_MS) return;
  lastRun = Date.now();
  try {
    await saveAppFiles();
    // One at a time: this must not slow down what the user is doing.
    for (const { type, key } of pickConversations(channels, contacts, times)) {
      await api.getMessages({ limit: MESSAGE_PAGE_SIZE, type, conversation_key: key });
    }
  } catch (err) {
    console.debug('Could not save copies for offline reading', err);
  }
}
