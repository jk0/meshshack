import { useSyncExternalStore } from 'react';

import type { FileHost } from '../types';

/**
 * Where attachments go, for the composer's wording, and which places hold
 * uploads of ours, whose pictures show in the chat. Set from the app settings.
 */
interface FileHostState {
  name: string;
  isCustom: boolean;
  origins: readonly string[];
}

const QUAX: FileHostState = { name: 'qu.ax', isCustom: false, origins: [] };
let state = QUAX;
const listeners = new Set<() => void>();

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function set(next: FileHostState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function setFileHost(host: FileHost | undefined): void {
  const custom = host?.upload_url ? originOf(host.upload_url) : null;
  set({
    name: custom ? new URL(custom).hostname : QUAX.name,
    isCustom: custom !== null,
    origins: host?.origins ?? [],
  });
}

/** An upload ended up here: show its picture without waiting for new settings. */
export function noteUploaded(url: string): void {
  const origin = originOf(url);
  if (state.isCustom && origin && !state.origins.includes(origin)) {
    set({ ...state, origins: [origin, ...state.origins] });
  }
}

export function isOnFileHost(url: string, origins = state.origins): boolean {
  const origin = originOf(url);
  return origin !== null && origins.includes(origin);
}

export function useFileHost(): FileHostState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state
  );
}
