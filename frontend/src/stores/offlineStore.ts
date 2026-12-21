import { useSyncExternalStore } from 'react';

/** The service worker sets this on a saved copy it gives when the server is out of reach. */
export const OFFLINE_HEADER = 'X-RemoteTerm-Offline';

// The first requests are made in index.html, before this loads.
let offline = (window as unknown as { __offline?: boolean }).__offline === true;
const listeners = new Set<() => void>();

function setOffline(next: boolean): void {
  if (next === offline) return;
  offline = next;
  for (const listener of listeners) listener();
}

window.addEventListener('remoteterm-offline', () => setOffline(true));

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Call with every API response: whether it came from the server or a saved copy. */
export function noteResponse(response: Pick<Response, 'headers'>): void {
  setOffline(response.headers?.get(OFFLINE_HEADER) === '1');
}

export function isOffline(): boolean {
  return offline;
}

export function useOffline(): boolean {
  return useSyncExternalStore(subscribe, isOffline);
}
