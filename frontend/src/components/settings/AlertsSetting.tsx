import { useEffect, useState } from 'react';

import type { AlertKinds, AppSettingsUpdate } from '../../types';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

const MAX_HOURS = 24 * 30;
const DEFAULT_HOURS = 24;

const ALL_ON: AlertKinds = {
  quiet_companions: true,
  quiet_repeaters: true,
  new_routes: true,
  relaying: true,
  battery: true,
};

const KINDS: [keyof AlertKinds, string][] = [
  ['quiet_companions', 'A favorite companion has not been heard'],
  ['quiet_repeaters', 'A favorite repeater, room server or sensor has not been heard'],
  ['new_routes', 'There is a new route to a favorite'],
  ['relaying', 'A repeater relays much less than usual'],
  ['battery', 'A tracked repeater is about to run out of battery'],
];

/** Which of the app's own alerts to get, and how long a favorite can go unheard first. */
export function AlertsSetting({
  hours,
  kinds = ALL_ON,
  onSave,
}: {
  hours: number;
  kinds?: AlertKinds;
  onSave: (update: AppSettingsUpdate) => Promise<void>;
}) {
  const [draft, setDraft] = useState(String(hours));
  useEffect(() => setDraft(String(hours)), [hours]);

  // 0 hours is how both "not heard" alerts were turned off before they had a checkbox.
  const quietOff = hours === 0;
  const isOn = (kind: keyof AlertKinds) =>
    kinds[kind] && !(quietOff && (kind === 'quiet_companions' || kind === 'quiet_repeaters'));

  const save = async (update: AppSettingsUpdate) => {
    try {
      await onSave(update);
    } catch (err) {
      setDraft(String(hours));
      toast.error('Failed to save', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  const toggle = (kind: keyof AlertKinds, on: boolean) => {
    const next = { ...kinds, [kind]: on };
    if (quietOff && on && (kind === 'quiet_companions' || kind === 'quiet_repeaters')) {
      const other = kind === 'quiet_companions' ? 'quiet_repeaters' : 'quiet_companions';
      return save({
        alert_kinds: { ...next, [other]: false },
        favorite_quiet_hours: DEFAULT_HOURS,
      });
    }
    return save({ alert_kinds: next });
  };

  const commitHours = async () => {
    const value = Number(draft);
    if (!Number.isInteger(value) || value < 1 || value > MAX_HOURS) {
      setDraft(String(hours));
      toast.error(`Enter a whole number of hours from 1 to ${MAX_HOURS}`);
      return;
    }
    if (value !== hours) await save({ favorite_quiet_hours: value });
  };

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Alerts</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        Get an alert in MeshShack, and in integrations with Send monitor alerts on, when:
      </p>
      <div className="space-y-2">
        {KINDS.map(([kind, label]) => (
          <div key={kind} className="flex items-center gap-2">
            <Checkbox
              id={`alert-${kind}`}
              checked={isOn(kind)}
              onCheckedChange={(checked) => void toggle(kind, checked === true)}
            />
            <Label htmlFor={`alert-${kind}`} className="font-normal">
              {label}
            </Label>
          </div>
        ))}
      </div>
      {isOn('quiet_companions') || isOn('quiet_repeaters') ? (
        <>
          <div className="flex items-center gap-2">
            <Label htmlFor="favorite-quiet-hours" className="shrink-0">
              Not heard for
            </Label>
            <Input
              id="favorite-quiet-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_HOURS}
              className="w-24"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => void commitHours()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
            />
            <span className="text-sm text-muted-foreground">hours</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Companions often advertise only now and then, so a day or more suits them. Repeaters
            advertise more often.
          </p>
        </>
      ) : null}
    </div>
  );
}
