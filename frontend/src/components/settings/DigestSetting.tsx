import { useEffect, useState } from 'react';

import { api } from '../../api';
import type { DigestSettings } from '../../types';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

const DEFAULTS: DigestSettings = { mode: 'off', time: '08:00', weekday: 6, timezone: 'UTC' };
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SELECT_CLASS =
  'h-10 rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

/** A summary notification every day or week. Off unless turned on. */
export function DigestSetting({
  digest = DEFAULTS,
  onSave,
}: {
  digest?: DigestSettings;
  onSave: (digest: DigestSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState(digest);
  const [sending, setSending] = useState(false);
  useEffect(() => setDraft(digest), [digest]);

  const save = async (change: Partial<DigestSettings>) => {
    const next = {
      ...draft,
      ...change,
      // The server may run in another zone, so say which one the time is in.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || draft.timezone,
    };
    if (!next.time) {
      setDraft(digest);
      return;
    }
    setDraft(next);
    try {
      await onSave(next);
    } catch (err) {
      setDraft(digest);
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  const sendNow = async () => {
    setSending(true);
    try {
      await api.sendMeshReport(draft.mode === 'weekly' ? 7 : 1);
      toast.success('Summary sent');
    } catch (err) {
      toast.error('Failed to send', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Summary Notification</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        One notification with message counts, mentions, and new nodes. The weekly one also says what
        changed on the mesh: nodes gone quiet, new routes, and repeaters carrying more or less. It
        goes to every device with Web Push on, and to Apprise, Pushover and Pushbullet integrations
        that send monitor alerts. The full report is always in Settings &gt; Statistics.
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <Label htmlFor="digest-mode">Send</Label>
          <select
            id="digest-mode"
            className={SELECT_CLASS}
            value={draft.mode}
            onChange={(e) => void save({ mode: e.target.value as DigestSettings['mode'] })}
          >
            <option value="off">Off</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
          </select>
        </div>
        {draft.mode === 'weekly' && (
          <div className="flex items-center gap-2">
            <Label htmlFor="digest-weekday">on</Label>
            <select
              id="digest-weekday"
              className={SELECT_CLASS}
              value={draft.weekday}
              onChange={(e) => void save({ weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((day, i) => (
                <option key={day} value={i}>
                  {day}
                </option>
              ))}
            </select>
          </div>
        )}
        {draft.mode !== 'off' && (
          <>
            <div className="flex items-center gap-2">
              <Label htmlFor="digest-time">at</Label>
              <Input
                id="digest-time"
                type="time"
                className="w-32"
                value={draft.time}
                onChange={(e) => setDraft({ ...draft, time: e.target.value })}
                onBlur={() => {
                  if (draft.time !== digest.time) void save({});
                }}
              />
            </div>
            <Button variant="outline" size="sm" disabled={sending} onClick={() => void sendNow()}>
              {sending ? 'Sending…' : 'Send one now'}
            </Button>
          </>
        )}
      </div>
      {draft.mode !== 'off' && (
        <p className="text-xs text-muted-foreground">
          The time is in {draft.timezone.replace(/_/g, ' ')}. It is sent even during quiet hours.
        </p>
      )}
    </div>
  );
}
