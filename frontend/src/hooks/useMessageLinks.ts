import { useEffect, useRef } from 'react';

import { api } from '../api';
import type { SearchNavigateTarget } from '../components/SearchView';
import { toast } from '../components/ui/sonner';
import type { Channel, Contact } from '../types';
import { parseHashMessageId } from '../utils/messageLink';
import { getContactDisplayName } from '../utils/pubkey';

/**
 * Opens `#message/<id>` links: looks the message up, then jumps to it the way a
 * search result does. Handles the link the page was opened with and links
 * opened later in the same tab.
 */
export function useMessageLinks({
  ready,
  channels,
  contacts,
  onNavigateToMessage,
}: {
  ready: boolean;
  channels: Channel[];
  contacts: Contact[];
  onNavigateToMessage: (target: SearchNavigateTarget) => void;
}) {
  const latest = useRef({ channels, contacts, onNavigateToMessage });
  // Read the link the page opened with now, during the first render: the
  // conversation router rewrites the hash (to Public) before `ready`.
  const initialMessageId = useRef(parseHashMessageId());
  useEffect(() => {
    latest.current = { channels, contacts, onNavigateToMessage };
  });

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;

    const open = async () => {
      const messageId = initialMessageId.current ?? parseHashMessageId();
      if (messageId === null) return;
      try {
        const { messages } = await api.getMessagesAround(messageId);
        const message = messages.find((m) => m.id === messageId);
        if (cancelled) return;
        // Handled: forget it only now, as StrictMode runs this effect twice in
        // development and cancels the first run, which must not use it up.
        initialMessageId.current = null;
        if (!message) {
          toast.error('Message not found', { description: 'It may have been deleted.' });
          return;
        }
        const { channels, contacts, onNavigateToMessage } = latest.current;
        const key = message.conversation_key;
        let name = key.slice(0, 12);
        if (message.type === 'CHAN') {
          name = channels.find((c) => c.key === key)?.name ?? name;
        } else {
          const contact = contacts.find((c) => c.public_key === key);
          if (contact) {
            name = getContactDisplayName(contact.name, contact.public_key, contact.last_advert);
          }
        }
        onNavigateToMessage({
          id: message.id,
          type: message.type,
          conversation_key: key,
          conversation_name: name,
        });
      } catch {
        if (!cancelled) toast.error('Could not open message link');
      }
    };

    void open();
    const onHashChange = () => void open();
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [ready]);
}
