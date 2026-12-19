import { useEffect, useState } from 'react';

import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

const MAX_HOURS = 24 * 30;

/** How long a favorite can go unheard before an alert; 0 turns the alert off. */
export function FavoriteAlertsSetting({
  hours,
  onSave,
}: {
  hours: number;
  onSave: (hours: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(String(hours));
  useEffect(() => setDraft(String(hours)), [hours]);

  const commit = async () => {
    const value = Number(draft);
    if (!Number.isInteger(value) || value < 0 || value > MAX_HOURS) {
      setDraft(String(hours));
      toast.error(`Enter a whole number of hours from 0 to ${MAX_HOURS}`);
      return;
    }
    if (value === hours) return;
    try {
      await onSave(value);
    } catch (err) {
      setDraft(String(hours));
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Favorite Alerts</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        Get an alert when a favorite contact goes quiet, and when RemoteTerm learns a new route to
        one.
      </p>
      <div className="flex items-center gap-2">
        <Label htmlFor="favorite-quiet-hours" className="shrink-0">
          Alert after
        </Label>
        <Input
          id="favorite-quiet-hours"
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_HOURS}
          className="w-24"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="text-sm text-muted-foreground">
          hours unheard {hours === 0 ? '(off)' : ''}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        0 turns the quiet alert off. Companions often advertise only now and then, so a day or more
        suits them; repeaters advertise more often.
      </p>
    </div>
  );
}
