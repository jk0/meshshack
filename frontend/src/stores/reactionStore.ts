import { useEffect, useRef } from 'react';

import { parseMeshCoreOneReaction, reactionTargetHash } from '../utils/meshcoreOpenPayloads';

/** Tells an open poll that a vote for it may have come in. */
const listeners = new Map<string, Set<() => void>>();

/** Call with the text of every message that arrives or is sent. */
export function noteReaction(text: string): void {
  const hash = reactionTargetHash(text);
  // A MeshCore One hash is a different kind, so any open poll could be the one.
  if (!hash && parseMeshCoreOneReaction(text.slice(text.indexOf(': ') + 1))) refreshReactions();
  if (hash) for (const listener of listeners.get(hash) ?? []) listener();
}

/** Reactions may have been missed while the connection was down. */
export function refreshReactions(): void {
  for (const set of listeners.values()) for (const listener of set) listener();
}

export function useReactionsChanged(hash: string, onChange: () => void): void {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const listener = () => onChangeRef.current();
    const set = listeners.get(hash) ?? new Set();
    listeners.set(hash, set.add(listener));
    return () => {
      set.delete(listener);
      if (set.size === 0 && listeners.get(hash) === set) listeners.delete(hash);
    };
  }, [hash]);
}
