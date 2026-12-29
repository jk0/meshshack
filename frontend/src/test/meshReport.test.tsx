import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { DigestSetting } from '../components/settings/DigestSetting';
import { MeshReportPanel } from '../components/settings/MeshReportPanel';

vi.mock('../api', () => ({ api: { getMeshReport: vi.fn(), sendMeshReport: vi.fn() } }));
vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('MeshReportPanel', () => {
  it('shows what changed and switches period', async () => {
    vi.mocked(api.getMeshReport).mockResolvedValue({
      days: 7,
      start: 0,
      end: 1,
      channel_messages: 12,
      channel_messages_before: 9,
      direct_messages: 2,
      mentions: 1,
      top_channels: [{ key: 'A', name: '#local', count: 8 }],
      new_count: 3,
      new_nodes: [{ public_key: 'aa', name: 'Ridge', type: 2, last_seen: null }],
      quiet_count: 0,
      quiet_nodes: [],
      route_changes: [{ public_key: 'bb', name: 'Tower', before: 0, after: 2 }],
      relay_changes: [{ public_key: null, name: 'Hill', before: 40, after: 12 }],
    });
    render(<MeshReportPanel />);
    expect(await screen.findByText('Ridge')).toBeInTheDocument();
    expect(screen.getByText('and 2 more')).toBeInTheDocument();
    expect(screen.getByText('direct → 2 hops')).toBeInTheDocument();
    expect(screen.getByText('40% → 12%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    await waitFor(() => expect(api.getMeshReport).toHaveBeenLastCalledWith(1));
  });

  it('does not show the last period under the new one while that loads', async () => {
    const week = { days: 7, channel_messages: 12, channel_messages_before: 9 };
    vi.mocked(api.getMeshReport).mockResolvedValue({
      ...week,
      start: 0,
      end: 1,
      direct_messages: 2,
      mentions: 1,
      top_channels: [],
      new_count: 0,
      new_nodes: [],
      quiet_count: 0,
      quiet_nodes: [],
      route_changes: [],
      relay_changes: [],
    });
    localStorage.clear();
    render(<MeshReportPanel />);
    expect(await screen.findByText('+33% vs week before')).toBeInTheDocument();
    vi.mocked(api.getMeshReport).mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(await screen.findByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('Channel messages')).toBeNull();
  });
});

describe('DigestSetting', () => {
  it('is off until chosen, then saves the schedule in this browser’s time zone', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<DigestSetting onSave={onSave} />);
    expect(screen.getByLabelText('Send')).toHaveValue('off');
    expect(screen.queryByRole('button', { name: 'Send one now' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Send'), { target: { value: 'weekly' } });
    expect(onSave).toHaveBeenCalledWith({
      mode: 'weekly',
      time: '08:00',
      weekday: 6,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Send one now' }));
    await waitFor(() => expect(api.sendMeshReport).toHaveBeenCalledWith(7));
  });
});
