import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ChannelActivity } from '../components/ChannelActivity';
import { HeardDirectPanel } from '../components/settings/HeardDirectPanel';
import { RepeaterHealthPanel } from '../components/settings/RepeaterHealthPanel';

const { api } = vi.hoisted(() => ({
  api: {
    getHeardDirect: vi.fn(),
    getChannelActivity: vi.fn(),
    getRepeaterHealth: vi.fn(),
    getRepeaterRelayHistory: vi.fn(),
  },
}));
vi.mock('../api', () => ({ api }));

describe('statistics extras', () => {
  it('lists nodes heard directly', async () => {
    api.getHeardDirect.mockResolvedValue({
      days: 7,
      nodes: [
        {
          public_key: 'aa'.repeat(32),
          name: 'N0CALL Repeater',
          type: 2,
          last_heard: Math.floor(Date.now() / 1000) - 120,
          first_heard: null,
          heard_count: 282,
          distance_km: null,
          direct_snr: 9.25,
        },
      ],
    });
    render(<HeardDirectPanel />);
    expect(await screen.findByText('N0CALL Repeater')).toBeInTheDocument();
    expect(screen.getByText('Repeater')).toBeInTheDocument();
    expect(screen.getByText('282')).toBeInTheDocument();
  });

  it('shows the busiest hour and the most active senders, you included', async () => {
    const byHour = Array(24).fill(0);
    byHour[19] = 40;
    byHour[8] = 5;
    api.getChannelActivity.mockResolvedValue({
      days: 30,
      total: 45,
      by_hour: byHour,
      top_senders: [
        { name: 'Al', is_you: false, count: 30, last_at: 1 },
        { name: null, is_you: true, count: 15, last_at: 2 },
      ],
    });
    render(<ChannelActivity channelKey="AB" />);
    expect(await screen.findByRole('img', { name: /busiest around 7/i })).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('30 msgs')).toBeInTheDocument();
  });

  it('opens a repeater’s two-week history from the health table', async () => {
    api.getRepeaterHealth.mockResolvedValue({
      recent_hours: 6,
      baseline_days: 7,
      repeaters: [
        {
          prefix: '109219',
          name: 'N0CALL Repeater',
          public_key: '109219' + '0'.repeat(58),
          recent_count: 10,
          recent_total: 20,
          baseline_count: 50,
          baseline_total: 100,
          last_relayed_at: null,
          status: 'ok',
        },
      ],
    });
    api.getRepeaterRelayHistory.mockResolvedValue({
      days: [
        { start: 1_766_000_000, count: 9, total: 10 },
        { start: 1_766_086_400, count: 1, total: 10 },
      ],
    });
    render(<RepeaterHealthPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'N0CALL Repeater' }));
    expect(
      await screen.findByRole('img', { name: /N0CALL Repeater: daily relay share/ })
    ).toBeInTheDocument();
    expect(api.getRepeaterRelayHistory).toHaveBeenCalledWith(
      '109219',
      '109219' + '0'.repeat(58),
      14
    );
  });
});
