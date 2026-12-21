import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { AreaAlertsSetting } from '../components/settings/AreaAlertsSetting';
import type { AreaAlertSettings, Channel } from '../types';

vi.mock('../api', () => ({
  api: { getAreaAlerts: vi.fn(), getAreaCounties: vi.fn(), sendAreaAlertTest: vi.fn() },
}));
vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ON: AreaAlertSettings = {
  enabled: true,
  counties: [{ id: 'NCC119', name: 'Mecklenburg' }],
  weather: 'warnings',
  emergencies: true,
  earthquake_magnitude: null,
  space_weather: false,
  notify_me: true,
  channel_key: null,
  since: 1,
};
const channels = [{ key: 'AB', name: '#weather' }] as Channel[];

describe('AreaAlertsSetting', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAreaCounties).mockResolvedValue([
      { id: 'NCC071', name: 'Gaston' },
      { id: 'NCC119', name: 'Mecklenburg' },
    ]);
    vi.mocked(api.getAreaAlerts).mockResolvedValue({
      last_ok: 5,
      error: null,
      recent: [
        {
          key: 'a',
          text: 'Tornado Warning: Gaston',
          found_at: 5,
          expires_at: null,
          announced: true,
          channel_state: 'sent',
        },
      ],
    });
  });

  it('is off, and asks for nothing, until turned on', () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<AreaAlertsSetting channels={channels} onSave={onSave} />);
    expect(screen.queryByLabelText('State')).toBeNull();
    expect(api.getAreaAlerts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, channel_key: null })
    );
  });

  it('adds a county, picks a channel and sends a test there', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<AreaAlertsSetting settings={ON} channels={channels} onSave={onSave} />);
    expect(await screen.findByText('Tornado Warning: Gaston')).toBeInTheDocument();
    expect(screen.getByText(/sent to the channel/)).toBeInTheDocument();

    await screen.findByRole('option', { name: 'Gaston' });
    expect(screen.queryByRole('option', { name: 'Mecklenburg' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Add a county'), { target: { value: 'NCC071' } });
    expect(onSave.mock.lastCall![0].counties).toHaveLength(2);

    expect(screen.queryByRole('button', { name: /Send a test/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('A channel'), { target: { value: 'AB' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send a test to #weather' }));
    await waitFor(() => expect(api.sendAreaAlertTest).toHaveBeenCalledWith('channel'));
  });
});
