import { describe, expect, it } from 'vitest';

import { ConversationMessageCache } from '../hooks/useConversationMessages';
import type { Message } from '../types';

function msg(id: number, text: string): Message {
  return {
    id,
    type: 'CHAN',
    conversation_key: 'CHAN',
    text,
    sender_timestamp: 1700000000 + id,
    received_at: 1700000000 + id,
    paths: null,
    txt_type: 0,
    signature: null,
    sender_key: null,
    outgoing: true,
    acked: 0,
    sender_name: null,
  };
}

describe('ConversationMessageCache.removeMessage', () => {
  it('drops a deleted message from the conversation that holds it', () => {
    const cache = new ConversationMessageCache();
    cache.set('a', { messages: [msg(1, 'one'), msg(2, 'two')], hasOlderMessages: false });
    cache.set('b', { messages: [msg(3, 'three')], hasOlderMessages: false });

    cache.removeMessage(2);

    expect(cache.get('a')?.messages.map((m) => m.id)).toEqual([1]);
    expect(cache.get('b')?.messages.map((m) => m.id)).toEqual([3]);
  });

  it('does not let a late echo of the deleted message back in', () => {
    const cache = new ConversationMessageCache();
    cache.set('a', { messages: [msg(1, 'one'), msg(2, 'two')], hasOlderMessages: false });

    cache.removeMessage(2);

    expect(cache.addMessage('a', { ...msg(2, 'two'), id: 99 })).toBe(false);
  });

  it('ignores an id no conversation holds', () => {
    const cache = new ConversationMessageCache();
    cache.set('a', { messages: [msg(1, 'one')], hasOlderMessages: false });
    cache.removeMessage(404);
    expect(cache.get('a')?.messages.map((m) => m.id)).toEqual([1]);
  });
});
