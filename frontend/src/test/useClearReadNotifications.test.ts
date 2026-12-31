import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useClearReadNotifications } from '../hooks/useClearReadNotifications';
import type { Conversation } from '../types';

vi.mock('../utils/pageInView', () => ({ isPageInView: () => inView }));
let inView = true;

const note = (url_hash: string, received_at?: number) => ({
  data: { url_hash, received_at },
  close: vi.fn(),
});
const channelOne = { type: 'channel', id: 'ONE', name: '#one' } as Conversation;

describe('useClearReadNotifications', () => {
  let shown: ReturnType<typeof note>[] = [];
  const getNotifications = vi.fn(async () => shown);

  beforeEach(() => {
    inView = true;
    getNotifications.mockClear();
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: async () => ({ getNotifications }) },
      configurable: true,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('closes only what was read, going by when the message came in', async () => {
    const read = note('#channel/ONE', 100);
    const newer = note('#channel/ONE', 101);
    const otherChat = note('#contact/aa', 50);
    const alert = note('', 50);
    const noTime = note('#channel/ONE');
    shown = [read, newer, otherChat, alert, noTime];
    renderHook(() => useClearReadNotifications(null, { 'channel-ONE': 100, 'contact-aa': null }));
    await waitFor(() => expect(read.close).toHaveBeenCalled());
    for (const kept of [newer, otherChat, alert, noTime]) expect(kept.close).not.toHaveBeenCalled();
  });

  it('closes those of the open chat, once someone is looking at it', async () => {
    const open = note('#channel/ONE', 100);
    const other = note('#channel/TWO', 100);
    shown = [open, other];
    inView = false;
    renderHook(() => useClearReadNotifications(channelOne, {}));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(open.close).not.toHaveBeenCalled();

    inView = true;
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(open.close).toHaveBeenCalled());
    expect(other.close).not.toHaveBeenCalled();
  });
});
