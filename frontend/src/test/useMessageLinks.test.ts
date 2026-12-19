import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useMessageLinks } from '../hooks/useMessageLinks';
import type { Channel } from '../types';

vi.mock('../api', () => ({
  api: {
    getMessagesAround: vi.fn().mockResolvedValue({
      messages: [{ id: 41 }, { id: 42, type: 'CHAN', conversation_key: 'AB' }],
      has_older: false,
      has_newer: false,
    }),
  },
}));

describe('useMessageLinks', () => {
  afterEach(() => {
    window.location.hash = '';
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
});
