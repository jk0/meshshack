import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { ReplyOfferBar } from '../components/ReplyOfferBar';
import { useNotificationReply } from '../hooks/useNotificationReply';
import type { Conversation, Message } from '../types';
import { parseNotificationTap } from '../utils/notificationReply';
import { parseHashConversation } from '../utils/urlHash';

vi.mock('../api', () => ({ api: { getMessagesAround: vi.fn() } }));

const KEY = 'AB'.repeat(16);
const message = {
  id: 9,
  type: 'CHAN',
  conversation_key: KEY,
  text: 'Bob: anyone on tonight?',
  sender_name: 'Bob',
} as Message;
const here = { type: 'channel', id: KEY, name: '#local' } as Conversation;

afterEach(() => window.history.replaceState(null, '', '#'));

describe('notification taps', () => {
  it('are told apart from a conversation name, and still open the conversation', () => {
    expect(parseNotificationTap(`#channel/${KEY}/?reply=9`)).toEqual({
      messageId: 9,
      replyNow: true,
      conversationHash: `#channel/${KEY}`,
    });
    expect(parseNotificationTap(`#channel/${KEY}/?from=9`)?.replyNow).toBe(false);
    expect(parseNotificationTap(`#channel/${KEY}/${encodeURIComponent('?reply=9')}`)).toBeNull();

    window.history.replaceState(null, '', `#channel/${KEY}/?reply=9`);
    expect(parseHashConversation()).toMatchObject({ type: 'channel', name: KEY });
  });

  it('offer the message once, until the reader moves on', async () => {
    vi.mocked(api.getMessagesAround).mockResolvedValue({
      messages: [message],
      has_older: false,
      has_newer: false,
    });
    window.history.replaceState(null, '', `#channel/${KEY}/?from=9`);
    const { result, rerender } = renderHook(({ at }) => useNotificationReply(at), {
      initialProps: { at: null as Conversation | null },
    });
    await act(async () => {});
    expect(window.location.hash).toBe(`#channel/${KEY}`);
    expect(result.current.replyOffer).toBeNull();

    rerender({ at: here });
    expect(result.current.replyOffer).toEqual({ message, now: false });
    rerender({ at: { ...here, id: 'CD' } });
    rerender({ at: here });
    expect(result.current.replyOffer).toBeNull();
  });

  it('quote the message when asked, or at once for the Reply button', () => {
    const onQuote = vi.fn();
    const onDone = vi.fn();
    const props = { isRoom: false, contactName: '#local', onQuote, onDone };
    const { unmount } = render(<ReplyOfferBar offer={{ message, now: false }} {...props} />);
    expect(onQuote).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Reply to Bob/ }));
    expect(onQuote).toHaveBeenCalledWith('@[Bob] «anyone on tonight?» ');
    expect(onDone).toHaveBeenCalledTimes(1);
    unmount();

    const dm = { ...message, type: 'PRIV', text: 'call me: now' } as Message;
    render(<ReplyOfferBar offer={{ message: dm, now: true }} {...props} />);
    expect(onQuote).toHaveBeenLastCalledWith('«call me: now» ');
    expect(onQuote).toHaveBeenCalledTimes(2);
  });
});
