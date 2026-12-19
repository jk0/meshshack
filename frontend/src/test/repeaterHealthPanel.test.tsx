import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RepeaterHealthPanel } from '../components/settings/RepeaterHealthPanel';

vi.mock('../api', () => ({
  api: {
    getRepeaterHealth: vi.fn().mockResolvedValue({
      recent_hours: 6,
      baseline_days: 7,
      repeaters: [
        {
          prefix: '5fefca',
          name: 'ITDaemon_RPR',
          public_key: '5fefca' + '00'.repeat(29),
          recent_count: 55,
          recent_total: 123,
          baseline_count: 930,
          baseline_total: 1000,
          last_relayed_at: null,
          status: 'quiet',
        },
        {
          prefix: '10',
          name: null,
          public_key: null,
          recent_count: 1,
          recent_total: 123,
          baseline_count: 2,
          baseline_total: 1000,
          last_relayed_at: null,
          status: 'not_enough_data',
        },
      ],
    }),
  },
}));

describe('RepeaterHealthPanel', () => {
  it('shows usual and current share, and flags a repeater that dropped', async () => {
    render(<RepeaterHealthPanel />);

    const row = (await screen.findByText('ITDaemon_RPR')).closest('tr')!;
    expect(row).toHaveTextContent('93%');
    expect(row).toHaveTextContent('45%');
    expect(row).toHaveTextContent('Much lower than usual');
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('Not enough data')).toBeInTheDocument();
  });
});
