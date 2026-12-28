import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({
  api: { getLongestRange: vi.fn(), getRepeaterAdvertPaths: vi.fn() },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../components/PathRouteMap', () => ({
  PathRouteMap: ({ resolved }: { resolved: { hops: unknown[] } }) => (
    <div>map with {resolved.hops.length} hops</div>
  ),
}));

import { LongestRangePanel } from '../components/settings/LongestRangePanel';

const now = Math.floor(Date.now() / 1000);
const entry = (key: string, name: string, hops: number) => ({
  public_key: key.repeat(32),
  name,
  hops,
  distance_km: 240,
  km_per_link: 240 / (hops + 1),
  path: { path: '1111'.repeat(hops), path_len: hops, received_at: now - 120 },
});

describe('LongestRangePanel', () => {
  beforeEach(() => {
    localStorage.clear();
    api.getRepeaterAdvertPaths.mockResolvedValue([]);
  });

  it('shows distance and link length, and opens the route on a map', async () => {
    api.getLongestRange.mockResolvedValue({
      days: 0,
      located: true,
      entries: [entry('aa', 'Ridge', 2), entry('bb', 'Al', 0)],
    });
    render(<LongestRangePanel />);

    expect(await screen.findByText(/ away · .+ per link · /)).toBeInTheDocument();
    expect(screen.getByText(/ away · heard directly · /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Map route from Ridge' }));
    expect(await screen.findByText('map with 2 hops')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Week', hidden: true }));
    await waitFor(() => expect(api.getLongestRange).toHaveBeenLastCalledWith(7));
  });

  it('says what is missing when the radio has no location', async () => {
    api.getLongestRange.mockResolvedValue({ days: 0, located: false, entries: [] });
    render(<LongestRangePanel />);
    expect(await screen.findByText(/Set this radio's location/)).toBeInTheDocument();
  });
});
