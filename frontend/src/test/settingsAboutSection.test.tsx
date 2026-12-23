import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetDebugSnapshot = vi.fn();
vi.mock('../api', () => ({
  api: { getDebugSnapshot: () => mockGetDebugSnapshot() },
}));

const mockToastError = vi.hoisted(() => vi.fn());
vi.mock('../components/ui/sonner', () => ({ toast: { error: mockToastError } }));

import { SettingsAboutSection } from '../components/settings/SettingsAboutSection';

const health = {
  status: 'ok',
  radio_connected: true,
  radio_initializing: false,
  connection_info: 'Serial: /dev/ttyUSB0',
  app_info: {
    version: '3.2.0-test',
    commit_hash: 'deadbeef',
  },
  database_size_mb: 1.2,
  oldest_undecrypted_timestamp: null,
  fanout_statuses: {},
  bots_disabled: false,
};

describe('SettingsAboutSection', () => {
  const tab = { location: { href: '' }, close: vi.fn() };

  beforeEach(() => {
    mockGetDebugSnapshot.mockReset();
    tab.location.href = '';
    tab.close.mockReset();
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    URL.createObjectURL = vi.fn(() => 'blob:snapshot');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the debug support snapshot as a button, not a GET link', () => {
    render(<SettingsAboutSection health={health} />);

    expect(screen.getByRole('button', { name: /Open debug support snapshot/i })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Open debug support snapshot/i })).toBeNull();
  });

  it('credits the original author and names this project', () => {
    render(<SettingsAboutSection health={health} />);

    expect(screen.getByRole('link', { name: 'Jack Kingsman' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'jk0' })).toHaveAttribute(
      'href',
      'https://github.com/jk0/meshshack'
    );
  });

  it('fetches the snapshot by POST and shows it in a new tab', async () => {
    mockGetDebugSnapshot.mockResolvedValue({ radio_probe: { performed: true } });
    render(<SettingsAboutSection health={health} />);

    fireEvent.click(screen.getByRole('button', { name: /Open debug support snapshot/i }));

    expect(window.open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(tab.location.href).toBe('blob:snapshot'));
    expect(mockGetDebugSnapshot).toHaveBeenCalledTimes(1);
  });

  it('closes the blank tab if the snapshot request fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetDebugSnapshot.mockRejectedValue(new Error('boom'));
    render(<SettingsAboutSection health={health} />);

    fireEvent.click(screen.getByRole('button', { name: /Open debug support snapshot/i }));

    await waitFor(() => expect(tab.close).toHaveBeenCalled());
    expect(mockToastError).toHaveBeenCalledWith('Could not make the debug snapshot');
  });
});
