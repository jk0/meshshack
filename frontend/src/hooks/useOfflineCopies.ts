import { useEffect, useRef } from 'react';

import type { Channel, Contact } from '../types';
import type { ConversationTimes } from '../utils/conversationState';
import { refreshOfflineCopies } from '../utils/offlineCopies';

/** After the app has settled, so that it does not compete with loading. */
const START_DELAY_MS = 10_000;

/** Keep this device's copies for offline reading fresh, while the app is on screen. */
export function useOfflineCopies(
  channels: Channel[],
  contacts: Contact[],
  times: ConversationTimes,
  loaded: boolean
): void {
  const latestRef = useRef({ channels, contacts, times });
  latestRef.current = { channels, contacts, times };
  useEffect(() => {
    if (!loaded) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      const latest = latestRef.current;
      void refreshOfflineCopies(latest.channels, latest.contacts, latest.times);
    };
    const timer = setTimeout(refresh, START_DELAY_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loaded]);
}
