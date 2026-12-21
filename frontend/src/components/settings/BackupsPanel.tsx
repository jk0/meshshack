import { useCallback, useEffect, useState } from 'react';

import { api, type BackupEntry } from '../../api';
import type { AppSettings, AppSettingsUpdate } from '../../types';
import { formatTime } from '../../utils/messageParser';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Daily database snapshots in data/backups, plus "Back up now" and downloads. */
export function BackupsPanel({
  appSettings,
  onSaveAppSettings,
}: {
  appSettings: AppSettings;
  onSaveAppSettings: (update: AppSettingsUpdate) => Promise<void>;
}) {
  const [backups, setBackups] = useState<BackupEntry[] | null>(null);
  const [working, setWorking] = useState(false);
  const savedKeep = appSettings.backup_keep ?? 7;
  const [keep, setKeep] = useState(String(savedKeep));
  useEffect(() => setKeep(String(savedKeep)), [savedKeep]);

  const refresh = useCallback(() => {
    api.getBackups().then(setBackups, () => setBackups([]));
  }, []);
  useEffect(refresh, [refresh]);

  const backUpNow = async () => {
    setWorking(true);
    try {
      const made = await api.createBackup();
      toast.success('Backup saved', { description: made.name });
      refresh();
    } catch (err) {
      toast.error('Backup failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setWorking(false);
    }
  };

  const saveKeep = async () => {
    const value = Number(keep);
    if (!Number.isInteger(value) || value < 0 || value > 90) {
      toast.error('Keep 0 to 90 backups');
      setKeep(String(savedKeep));
      return;
    }
    if (value === savedKeep) return;
    try {
      await onSaveAppSettings({ backup_keep: value });
    } catch (err) {
      setKeep(String(savedKeep));
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Backups</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        A snapshot of the database is saved once a day in the <code>backups</code> folder next to it
        (the data volume in Docker). Download one to keep a copy off this machine. To restore, stop
        RemoteTerm and replace <code>meshcore.db</code> with the downloaded file.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="backup-keep" className="text-xs text-muted-foreground">
            Daily backups to keep (0 = off)
          </Label>
          <Input
            id="backup-keep"
            type="number"
            min="0"
            max="90"
            value={keep}
            onChange={(e) => setKeep(e.target.value)}
            onBlur={() => void saveKeep()}
            className="w-24"
          />
        </div>
        <Button variant="outline" onClick={() => void backUpNow()} disabled={working}>
          {working ? 'Backing up…' : 'Back up now'}
        </Button>
      </div>
      {backups && backups.length > 0 ? (
        <ul className="divide-y divide-border rounded-md border border-border text-sm">
          {backups.map((backup) => (
            <li key={backup.name} className="flex items-center justify-between gap-3 px-3 py-2">
              <span>
                {formatTime(backup.created_at)}
                <span className="ml-2 text-muted-foreground">{formatSize(backup.size)}</span>
              </span>
              <a
                href={`./api/backups/${encodeURIComponent(backup.name)}`}
                download={backup.name}
                className="font-medium text-primary hover:underline"
              >
                Download
              </a>
            </li>
          ))}
        </ul>
      ) : (
        backups && <p className="text-sm text-muted-foreground">No backups yet.</p>
      )}
    </div>
  );
}
