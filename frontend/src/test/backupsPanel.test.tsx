import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BackupsPanel } from '../components/settings/BackupsPanel';
import type { AppSettings } from '../types';

const { getBackups, createBackup } = vi.hoisted(() => ({
  getBackups: vi.fn(),
  createBackup: vi.fn(),
}));
vi.mock('../api', () => ({ api: { getBackups, createBackup } }));
vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const backup = { name: 'meshcore-20261219-030000.db', size: 19_000_000, created_at: 1_766_000_000 };

describe('BackupsPanel', () => {
  it('lists backups with download links and takes one on demand', async () => {
    getBackups.mockResolvedValue([backup]);
    createBackup.mockResolvedValue(backup);
    render(
      <BackupsPanel appSettings={{ backup_keep: 7 } as AppSettings} onSaveAppSettings={vi.fn()} />
    );

    const link = await screen.findByRole('link', { name: 'Download' });
    expect(link).toHaveAttribute('href', `./api/backups/${backup.name}`);
    expect(screen.getByText('18.1 MB')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    await waitFor(() => expect(createBackup).toHaveBeenCalledTimes(1));
  });

  it('saves the number of backups to keep', async () => {
    getBackups.mockResolvedValue([]);
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <BackupsPanel appSettings={{ backup_keep: 7 } as AppSettings} onSaveAppSettings={onSave} />
    );
    expect(await screen.findByText('No backups yet.')).toBeInTheDocument();

    const input = screen.getByLabelText('Daily backups to keep (0 = off)');
    fireEvent.change(input, { target: { value: '14' } });
    fireEvent.blur(input);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ backup_keep: 14 }));
  });
});
