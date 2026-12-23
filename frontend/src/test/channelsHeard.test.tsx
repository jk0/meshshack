import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { ChannelsHeardPanel } from '../components/settings/ChannelsHeardPanel';
import type { HeardChannels } from '../types';

vi.mock('../api', () => ({
  api: {
    getChannelsHeard: vi.fn(),
    tryChannelName: vi.fn(),
    createChannel: vi.fn(),
    decryptHistoricalPackets: vi.fn(),
  },
}));
vi.mock('../components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const HEARD: HeardChannels = {
  days: 7,
  checked_at: 5,
  channels: [
    { key: 'AA', name: '#madison', added: true, messages: 107, last_heard: 5 },
    { key: 'BB', name: '#weather', added: false, messages: 43, last_heard: 5 },
  ],
  unnamed_packets: 900,
};

describe('ChannelsHeardPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getChannelsHeard).mockResolvedValue(HEARD);
    vi.mocked(api.createChannel).mockResolvedValue({ key: 'BB', name: '#weather' } as never);
  });

  it('adds a channel, with older messages only when asked', async () => {
    render(<ChannelsHeardPanel />);
    expect(await screen.findByText('Added')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add #madison' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add #weather' }));
    await waitFor(() => expect(api.getChannelsHeard).toHaveBeenCalledTimes(2));
    expect(api.createChannel).toHaveBeenCalledWith('#weather');
    expect(api.decryptHistoricalPackets).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Add #weather' }));
    await waitFor(() =>
      expect(api.decryptHistoricalPackets).toHaveBeenCalledWith({
        key_type: 'channel',
        channel_key: 'BB',
        channel_name: '#weather',
      })
    );
  });

  it('offers the Channel Finder only where the browser can run it', async () => {
    const open = vi.fn();
    const { unmount } = render(<ChannelsHeardPanel onOpenFinder={open} />);
    await screen.findByText('Added');
    expect(screen.queryByRole('button', { name: 'Search harder' })).toBeNull();
    unmount();

    Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true });
    try {
      render(<ChannelsHeardPanel onOpenFinder={open} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Search harder' }));
      expect(open).toHaveBeenCalledOnce();
      expect(api.tryChannelName).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'gpu');
    }
  });

  it('tries a name on the packets without one', async () => {
    vi.mocked(api.tryChannelName).mockResolvedValue({ name: '#mke', packets: 0 });
    render(<ChannelsHeardPanel />);
    expect(await screen.findByText(/900 more channel packets/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hashtag name to try'), { target: { value: ' mke ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Try' }));
    await waitFor(() => expect(api.tryChannelName).toHaveBeenCalledWith('mke'));
  });

  it('says so while the server is still looking', async () => {
    vi.mocked(api.getChannelsHeard).mockResolvedValue({
      ...HEARD,
      checked_at: null,
      channels: [],
      unnamed_packets: 0,
    });
    render(<ChannelsHeardPanel />);
    expect(await screen.findByRole('status')).toHaveTextContent('Still looking');
    expect(screen.queryByText('None heard yet.')).toBeNull();
  });
});
