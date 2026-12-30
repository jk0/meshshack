import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAppBadge } from '../hooks/useAppBadge';
import type { Contact } from '../types';
import { getAppBadgeCount } from '../utils/appBadge';

const contacts = [
  { public_key: 'aa', type: 1 },
  { public_key: 'bb', type: 2 },
  { public_key: 'cc', type: 3 },
] as Contact[];

const input = {
  unreadCounts: {
    'channel-one': 4,
    'channel-two': 7,
    'channel-three': 9,
    'contact-aa': 2,
    'contact-bb': 5,
    'contact-cc': 6,
    'contact-unknown': 1,
  },
  mentions: { 'channel-two': true, 'contact-cc': true },
  contacts,
  pushConversations: ['channel-one'],
  pushMentions: false,
};

describe('getAppBadgeCount', () => {
  it('counts only chats with notifications on', () => {
    expect(getAppBadgeCount(input)).toBe(4);
  });

  it('adds DMs from people, and one per chat that mentions you', () => {
    // 4 pushed + 2 and 1 from DMs + the mentions in a channel and a room.
    expect(getAppBadgeCount({ ...input, pushMentions: true })).toBe(9);
  });
});

describe('useAppBadge', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'setAppBadge');
  });

  it('leaves the icon alone until counts are loaded, then follows every refresh', () => {
    const setAppBadge = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'setAppBadge', { value: setAppBadge, configurable: true });
    const { rerender } = renderHook((props) => useAppBadge(props), {
      initialProps: { ...input, unreadCounts: {}, ready: true },
    });
    expect(setAppBadge).not.toHaveBeenCalled();

    rerender({ ...input, ready: false });
    expect(setAppBadge).not.toHaveBeenCalled();

    rerender({ ...input, ready: true });
    expect(setAppBadge).toHaveBeenLastCalledWith(4);

    rerender({ ...input, unreadCounts: {}, ready: true });
    expect(setAppBadge).toHaveBeenLastCalledWith(0);
    rerender({ ...input, unreadCounts: {}, ready: true });
    expect(setAppBadge).toHaveBeenCalledTimes(3);
  });
});
