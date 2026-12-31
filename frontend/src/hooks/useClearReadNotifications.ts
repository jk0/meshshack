import { useEffect } from 'react';

import type { Conversation } from '../types';
import { getStateKey } from '../utils/conversationState';
import { isPageInView } from '../utils/pageInView';

interface NotificationData {
  url_hash?: string;
  /** When the server received the newest message this is about (seconds). */
  received_at?: number | null;
}

/** `#channel/<key>` or `#contact/<key>` as the conversation's state key. */
function stateKeyOf(urlHash: string | undefined): string | null {
  const match = /^#(channel|contact)\/([^/?]+)/.exec(urlHash ?? '');
  return match ? getStateKey(match[1] as 'channel' | 'contact', match[2]) : null;
}

async function closeNotifications(
  isRead: (stateKey: string, receivedAt: number | null) => boolean
): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    for (const notification of (await registration?.getNotifications?.()) ?? []) {
      const data = (notification.data ?? {}) as NotificationData;
      const stateKey = stateKeyOf(data.url_hash);
      if (stateKey && isRead(stateKey, data.received_at ?? null)) notification.close();
    }
  } catch {
    // Not every browser lists its notifications; then they stay.
  }
}

/**
 * Takes down push notifications once their message has been read, here or on
 * another device. On Android that also removes the dot on the app's icon.
 */
export function useClearReadNotifications(
  activeConversation: Conversation | null,
  lastReadAts: Record<string, number | null>
): void {
  // Goes by the time read up to, not by the unread count: a page that was
  // asleep may not know yet of the message a notification is about, and muted
  // channels are never counted.
  useEffect(() => {
    if (Object.keys(lastReadAts).length === 0) return;
    void closeNotifications(
      (stateKey, receivedAt) => receivedAt !== null && receivedAt <= (lastReadAts[stateKey] ?? 0)
    );
  }, [lastReadAts]);

  const type = activeConversation?.type;
  const openKey =
    activeConversation && (type === 'channel' || type === 'contact')
      ? getStateKey(type, activeConversation.id)
      : null;
  useEffect(() => {
    if (!openKey) return;
    const clearOpen = () => {
      if (isPageInView()) void closeNotifications((stateKey) => stateKey === openKey);
    };
    // Deferred, as focus events fire before hasFocus() changes in some browsers.
    const onReturn = () => window.setTimeout(clearOpen, 0);
    clearOpen();
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [openKey]);
}
