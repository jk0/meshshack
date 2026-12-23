import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrackerPanel } from '../components/CrackerPanel';

vi.mock('meshcore-hashtag-cracker', () => ({
  GroupTextCracker: class {
    isGpuAvailable() {
      return false;
    }
    destroy() {}
    setWordlist() {}
    abort() {}
  },
}));

vi.mock('nosleep.js', () => ({
  default: class {
    enable() {}
    disable() {}
  },
}));

vi.mock('../api', () => ({
  api: {
    getUndecryptedPacketCount: vi.fn(),
  },
}));

vi.mock('../components/ui/sonner', () => ({
  toast: {
    error: vi.fn(),
  },
}));

import { api } from '../api';
import { MAX_RAW_PACKETS, clearRawPackets, recordRawPacket } from '../stores/rawPacketStore';
import type { RawPacket } from '../types';

const mockedApi = vi.mocked(api);

describe('CrackerPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getUndecryptedPacketCount.mockResolvedValue({ count: 0 });
  });

  it('allows clearing max length while editing', async () => {
    render(
      <CrackerPanel channels={[]} onChannelCreate={vi.fn()} onClose={vi.fn()} visible={false} />
    );

    await waitFor(() => {
      expect(mockedApi.getUndecryptedPacketCount).toHaveBeenCalled();
    });

    const maxLengthInput = screen.getByLabelText('Max Length:') as HTMLInputElement;
    fireEvent.change(maxLengthInput, { target: { value: '' } });

    expect(maxLengthInput.value).toBe('');
  });

  it('can be closed', () => {
    const onClose = vi.fn();
    render(<CrackerPanel channels={[]} onChannelCreate={vi.fn()} onClose={onClose} visible />);
    fireEvent.click(screen.getByRole('button', { name: 'Close Channel Finder' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('queues packets that arrive once the feed is full', async () => {
    clearRawPackets();
    const packet = (id: number): RawPacket => ({
      id,
      observation_id: id,
      timestamp: 1_700_000_000 + id,
      data: `1500${id.toString(16).padStart(8, '0')}`,
      payload_type: 'GROUP_TEXT',
      snr: null,
      rssi: null,
      decrypted: false,
      decrypted_info: null,
    });
    for (let id = 1; id <= MAX_RAW_PACKETS; id++) recordRawPacket(packet(id));
    render(
      <CrackerPanel channels={[]} onChannelCreate={vi.fn()} onClose={vi.fn()} visible={false} />
    );
    const pending = () => screen.getByText(/^Pending:/).textContent;
    await waitFor(() => expect(pending()).toBe(`Pending: ${MAX_RAW_PACKETS}`));

    act(() => recordRawPacket(packet(MAX_RAW_PACKETS + 1)));
    await waitFor(() => expect(pending()).toBe(`Pending: ${MAX_RAW_PACKETS + 1}`));
    act(() => clearRawPackets());
  });
});
