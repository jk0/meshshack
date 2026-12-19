import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { useMessageLinks } from '../hooks/useMessageLinks';
import type { Channel, MessagesAroundResponse } from '../types';

const around = {
  messages: [{ id: 41 }, { id: 42, type: 'CHAN', conversation_key: 'AB' }],
  has_older: false,
  has_newer: false,
} as MessagesAroundResponse;

vi.mock('../api', () => ({
  api: {
    getMessagesAround: vi.fn(),
  },
}));

describe('useMessageLinks', () => {
  afterEach(() => {
    window.location.hash = '';
    vi.mocked(api.getMessagesAround).mockReset();
  });

  beforeEach(() => {
    vi.mocked(api.getMessagesAround).mockResolvedValue(around);
  });

  it('jumps to the linked message once lists are loaded', async () => {
    window.location.hash = '#message/42';
    const onNavigateToMessage = vi.fn();
    const channels = [{ key: 'AB', name: '#local' }] as Channel[];
    const { rerender } = renderHook(
      ({ ready }) => useMessageLinks({ ready, channels, contacts: [], onNavigateToMessage }),
      { initialProps: { ready: false } }
    );
    await act(async () => {});
    expect(onNavigateToMessage).not.toHaveBeenCalled();

    rerender({ ready: true });
    await act(async () => {});
    expect(onNavigateToMessage).toHaveBeenCalledWith({
      id: 42,
      type: 'CHAN',
      conversation_key: 'AB',
      conversation_name: '#local',
    });
  });

  it('still opens the link after the router rewrites the hash', async () => {
    window.location.hash = '#message/42';
    const onNavigateToMessage = vi.fn();
    const { rerender } = renderHook(
      ({ ready }) => useMessageLinks({ ready, channels: [], contacts: [], onNavigateToMessage }),
      { initialProps: { ready: false } }
    );
    // The conversation router falls back to Public before lists are ready.
    window.history.replaceState(null, '', '#channel/public/Public');

    rerender({ ready: true });
    await act(async () => {});
    expect(onNavigateToMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });

  it('opens the saved link when StrictMode reruns the effect after the hash is rewritten', async () => {
    window.location.hash = '#message/42';
    // The router rewrites the hash during the first effect pass. StrictMode
    // then runs the effect again; the saved id has to survive that.
    vi.mocked(api.getMessagesAround).mockImplementation(async () => {
      window.history.replaceState(null, '', '#channel/public/Public');
      return around;
    });
    const onNavigateToMessage = vi.fn();
    renderHook(
      () => useMessageLinks({ ready: true, channels: [], contacts: [], onNavigateToMessage }),
      { wrapper: StrictMode }
    );

    await act(async () => {});
    expect(api.getMessagesAround).toHaveBeenCalledTimes(2);
    expect(onNavigateToMessage).toHaveBeenCalledTimes(1);
    expect(onNavigateToMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });
});
