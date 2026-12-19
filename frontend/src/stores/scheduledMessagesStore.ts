import { useEffect, useSyncExternalStore } from 'react';

import { api, type ScheduledMessage } from '../api';

/**
 * Scheduled messages, shared by the composer's schedule button and the strip
 * above it. Refreshed on change and once a minute (the server sends them).
 */
let items: ScheduledMessage[] = [];
const listeners = new Set<() => void>();
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

export async function refreshScheduledMessages(): Promise<void> {
  try {
    const result = await api.getScheduledMessages();
    items = Array.isArray(result) ? result : [];
    notify();
  } catch {
    // Keep the last list; the next refresh tries again.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useScheduledMessages(type: string, key: string): ScheduledMessage[] {
  useEffect(() => {
    users += 1;
    if (users === 1) {
      void refreshScheduledMessages();
      timer = setInterval(() => void refreshScheduledMessages(), 60_000);
    }
    return () => {
      users -= 1;
      if (users === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    };
  }, []);
  const all = useSyncExternalStore(subscribe, () => items);
  const lowered = key.toLowerCase();
  return all.filter(
    (item) => item.conversation_type === type && item.conversation_key.toLowerCase() === lowered
  );
}
