import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { useRecentPackets } from '../hooks/usePacketHistory';
import { clearRawPackets, resetRawPacketStore } from '../stores/rawPacketStore';
import { getVisualizerSettings, VISUALIZER_SETTINGS_KEY } from '../utils/visualizerSettings';

describe('useRecentPackets', () => {
  beforeEach(() => {
    localStorage.clear();
    resetRawPacketStore();
  });

  it('loads the window once ready, and again after the connection was lost', async () => {
    const load = vi.spyOn(api, 'getPacketHistory').mockResolvedValue({
      packets: [{ id: 1, timestamp: 1, data: '00', decrypted: false, decrypted_info: null }],
      has_more: false,
    });
    const { result, rerender } = renderHook(({ ready }) => useRecentPackets(ready, 30), {
      initialProps: { ready: false },
    });
    expect(load).not.toHaveBeenCalled();

    rerender({ ready: true });
    await waitFor(() => expect(result.current).toHaveLength(1));
    const { since, until } = load.mock.calls[0][0];
    expect(until - since).toBe(1800);

    // Nothing was buffered yet, but time went by all the same.
    act(() => clearRawPackets());
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});

describe('the recently heard window', () => {
  it.each([
    [{ pruneStaleMinutes: 5 }, 30],
    [{ pruneStaleMinutes: 12 }, 12],
    [{ pruneStaleMinutes: 12, recentMinutes: 5 }, 5],
    [{}, 30],
  ])('reads %j as %i minutes', (saved, minutes) => {
    localStorage.setItem(VISUALIZER_SETTINGS_KEY, JSON.stringify(saved));
    expect(getVisualizerSettings().recentMinutes).toBe(minutes);
  });
});
