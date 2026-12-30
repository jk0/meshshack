import { useEffect, useRef } from 'react';

import { getAppBadgeCount, type AppBadgeInput } from '../utils/appBadge';

/**
 * Keeps the number on the installed app's icon right while the app is open.
 * While it is closed, the service worker sets it from each push.
 */
export function useAppBadge({
  ready,
  unreadCounts,
  mentions,
  contacts,
  pushConversations,
  pushMentions,
}: AppBadgeInput & { ready: boolean }): void {
  // The empty counts from before the first answer say nothing about the icon.
  const initialCountsRef = useRef(unreadCounts);

  // Also runs when a refresh brings the same number: a push may have changed
  // the icon since.
  useEffect(() => {
    if (!ready || unreadCounts === initialCountsRef.current) return;
    if (!('setAppBadge' in navigator)) return;
    const count = getAppBadgeCount({
      unreadCounts,
      mentions,
      contacts,
      pushConversations,
      pushMentions,
    });
    // Refused without permission for notifications (iOS).
    navigator.setAppBadge(count).catch(() => {});
  }, [ready, unreadCounts, mentions, contacts, pushConversations, pushMentions]);
}
