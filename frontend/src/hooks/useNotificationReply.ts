import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api';
import type { Conversation, Message } from '../types';
import { parseNotificationTap } from '../utils/notificationReply';

export interface ReplyOffer {
  message: Message;
  /** Quote it in the message box at once. */
  now: boolean;
}

/** The message whose notification was tapped, to reply to, while its conversation is open. */
export function useNotificationReply(activeConversation: Conversation | null) {
  // Read during the first render: the router rewrites the hash soon after.
  const initialTap = useRef(parseNotificationTap());
  const [offer, setOffer] = useState<ReplyOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const tap = initialTap.current ?? parseNotificationTap();
      if (!tap) return;
      // So that a reload does not offer it again.
      if (parseNotificationTap()) {
        window.history.replaceState(window.history.state, '', tap.conversationHash);
      }
      try {
        const { messages } = await api.getMessagesAround(tap.messageId);
        if (cancelled) return;
        // Forgotten only now: StrictMode cancels the first run in development.
        initialTap.current = null;
        const message = messages.find((m) => m.id === tap.messageId);
        if (message) setOffer({ message, now: tap.replyNow });
      } catch {
        // The conversation is open all the same.
        if (!cancelled) initialTap.current = null;
      }
    };
    void load();
    const onHashChange = () => void load();
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  // Gone once the reader moves on to another conversation.
  const activeId = activeConversation?.id;
  useEffect(() => {
    if (activeId)
      setOffer((prev) => (prev && prev.message.conversation_key !== activeId ? null : prev));
  }, [activeId]);

  const clearOffer = useCallback(() => setOffer(null), []);
  return {
    replyOffer: offer && offer.message.conversation_key === activeId ? offer : null,
    clearReplyOffer: clearOffer,
  };
}
