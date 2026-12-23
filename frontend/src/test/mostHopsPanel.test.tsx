import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({
  api: { getMostHops: vi.fn(), getRepeaterAdvertPaths: vi.fn() },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../components/PathRouteMap', () => ({
  PathRouteMap: ({ resolved }: { resolved: { hops: unknown[] } }) => (
    <div>map with {resolved.hops.length} hops</div>
  ),
}));

import { MostHopsPanel } from '../components/settings/MostHopsPanel';
import type { Contact, RadioConfig } from '../types';

const now = Math.floor(Date.now() / 1000);
const entry = (id: number, sender: string, overrides = {}) => ({
  message_id: id,
  type: 'CHAN',
  sender_name: sender,
  sender_key: null,
  conversation_name: '#far',
  hops: 3,
  path: { path: '111122223333', path_len: 3, received_at: now - 120 },
  ...overrides,
});

describe('MostHopsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    api.getRepeaterAdvertPaths.mockResolvedValue([]);
    api.getMostHops.mockResolvedValue({
      days: 0,
      entries: [entry(1, 'Al'), entry(2, 'Bo', { type: 'PRIV', conversation_name: null })],
    });
  });

  it('shows who, where and how far, and opens the route on a map', async () => {
    const al = { public_key: 'aa'.repeat(32), name: 'Al', type: 1, lat: 36, lon: -80 } as Contact;
    const config = { public_key: 'cc'.repeat(32), name: 'Me', lat: 35, lon: -80 } as RadioConfig;
    render(<MostHopsPanel contacts={[al]} config={config} />);

    expect(await screen.findByText(/^#far · .+ away · /)).toBeInTheDocument();
    expect(screen.getByText(/^Direct message · /)).not.toHaveTextContent('away');

    fireEvent.click(screen.getByRole('button', { name: 'Map route from Al' }));
    expect(await screen.findByText('map with 3 hops')).toBeInTheDocument();
    expect(screen.getByText('Route from Al')).toBeInTheDocument();
  });

  it('asks again for another period', async () => {
    render(<MostHopsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
    await waitFor(() => expect(api.getMostHops).toHaveBeenLastCalledWith(7));
  });
});
