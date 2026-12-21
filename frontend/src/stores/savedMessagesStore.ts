import { useSyncExternalStore } from 'react';

import { api } from '../api';
import { toast } from '../components/ui/sonner';

/** Ids of the messages the user saved. Kept on the server, so shared by every browser. */
let savedIds: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();

function replace(ids: ReadonlySet<number>): void {
  savedIds = ids;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Run on every WebSocket connect: changes made while away were missed. */
export async function syncSavedMessages(): Promise<void> {
  try {
    replace(new Set(await api.getSavedMessageIds()));
  } catch (err) {
    console.debug('Could not load saved messages', err);
  }
}

/** Take a change made here or in another browser (`message_saved`). */
export function setMessageSaved(messageId: number, saved: boolean): void {
  if (savedIds.has(messageId) === saved) return;
  const next = new Set(savedIds);
  if (saved) next.add(messageId);
  else next.delete(messageId);
  replace(next);
}

export async function saveMessage(messageId: number, saved: boolean): Promise<void> {
  try {
    await api.setMessageSaved(messageId, saved);
    setMessageSaved(messageId, saved);
    toast.success(saved ? 'Message saved' : 'Removed from saved messages');
  } catch (err) {
    toast.error(saved ? 'Failed to save message' : 'Failed to remove message', {
      description: err instanceof Error ? err.message : undefined,
    });
  }
}

export function useSavedMessageIds(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, () => savedIds);
}
