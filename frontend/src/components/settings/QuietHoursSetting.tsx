import { useEffect, useState } from 'react';

import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';
import type { QuietHours } from '../../types';

const DEFAULTS: QuietHours = {
  enabled: false,
  start: '22:00',
  end: '07:00',
  timezone: 'UTC',
  allow_dms: true,
  allow_favorites: true,
  allow_mentions: true,
};

const EXCEPTIONS = [
  ['allow_dms', 'Direct messages from people'],
  ['allow_favorites', 'Anything from a favorite contact'],
  ['allow_mentions', 'Mentions and watch words'],
] as const;

/** Hold notifications between two times of day. Off unless turned on. */
export function QuietHoursSetting({
  quietHours = DEFAULTS,
  onSave,
}: {
  quietHours?: QuietHours;
  onSave: (quietHours: QuietHours) => Promise<void>;
}) {
  const [draft, setDraft] = useState(quietHours);
  useEffect(() => setDraft(quietHours), [quietHours]);

  const save = async (change: Partial<QuietHours>) => {
    const next = {
      ...draft,
      ...change,
      // The server may run in another zone, so say which one the times are in.
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || draft.timezone,
    };
    if (!next.start || !next.end || next.start === next.end) {
      setDraft(quietHours);
      toast.error('Quiet hours need two different times');
      return;
    }
    setDraft(next);
    try {
      await onSave(next);
    } catch (err) {
      setDraft(quietHours);
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  const timeInput = (field: 'start' | 'end', label: string) => (
    <div className="flex items-center gap-2">
      <Label htmlFor={`quiet-hours-${field}`}>{label}</Label>
      <Input
        id={`quiet-hours-${field}`}
        type="time"
        className="w-32"
        value={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}
        onBlur={() => {
          if (draft[field] !== quietHours[field]) void save({});
        }}
      />
    </div>
  );

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Quiet Hours</h3>
      <label className="flex items-start gap-3 cursor-pointer">
        <Checkbox
          checked={draft.enabled}
          onCheckedChange={(checked) => void save({ enabled: checked === true })}
          aria-label="Hold notifications overnight"
          className="mt-0.5"
        />
        <div>
          <span className="text-sm">Hold notifications overnight</span>
          <p className="text-[0.8125rem] text-muted-foreground">
            Applies to Web Push, desktop notifications, and Apprise, Pushover and Pushbullet
            integrations. When quiet hours end, phones and integrations get one summary of what was
            held. Messages still arrive in RemoteTerm as usual.
          </p>
        </div>
      </label>

      {draft.enabled && (
        <div className="space-y-3 pl-7">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {timeInput('start', 'From')}
            {timeInput('end', 'to')}
          </div>
          <p className="text-xs text-muted-foreground">
            Times are in {draft.timezone.replace(/_/g, ' ')}.
          </p>
          <div className="space-y-2">
            <p className="text-sm">Still notify me of:</p>
            {EXCEPTIONS.map(([field, label]) => (
              <label key={field} className="flex items-center gap-3 cursor-pointer">
                <Checkbox
                  checked={draft[field]}
                  onCheckedChange={(checked) => void save({ [field]: checked === true })}
                  aria-label={label}
                />
                <span className="text-sm">{label}</span>
              </label>
            ))}
            <p className="text-xs text-muted-foreground">
              This only lets notifications through that are already turned on. It does not add new
              ones.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
