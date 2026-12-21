import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';

import { api } from '../../api';
import type { AreaAlertSettings, AreaAlertStatus, AreaCounty, Channel } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Label } from '../ui/label';
import { toast } from '../ui/sonner';

const DEFAULTS: AreaAlertSettings = {
  enabled: false,
  counties: [],
  weather: 'warnings',
  emergencies: true,
  earthquake_magnitude: null,
  space_weather: false,
  notify_me: true,
  channel_key: null,
  since: 0,
};

const STATES =
  'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI'.split(
    ' '
  );
const MAX_COUNTIES = 25;
const REFRESH_MS = 60_000;

const SELECT_CLASS =
  'h-10 max-w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50';

const CHANNEL_STATES = {
  waiting: 'waiting for the radio',
  sent: 'sent to the channel',
  missed: 'not sent to the channel: the radio was away',
  limited: 'not sent to the channel: too many in an hour',
  unconfirmed: 'sent to the channel, but the radio did not confirm it',
} as const;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

/** Weather, emergency, earthquake and space weather alerts. Off unless turned on. */
export function AreaAlertsSetting({
  settings = DEFAULTS,
  channels,
  onSave,
}: {
  settings?: AreaAlertSettings;
  channels: Channel[];
  onSave: (settings: AreaAlertSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);

  const save = async (change: Partial<AreaAlertSettings>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    try {
      await onSave(next);
    } catch (err) {
      setDraft(settings);
      toast.error('Failed to save', { description: errorText(err) });
    }
  };

  const check = (
    field: 'emergencies' | 'space_weather' | 'notify_me',
    label: string,
    detail: string
  ) => (
    <label className="flex cursor-pointer items-start gap-3">
      <Checkbox
        checked={draft[field]}
        onCheckedChange={(checked) => void save({ [field]: checked === true })}
        aria-label={label}
        className="mt-0.5"
      />
      <span>
        <span className="text-sm">{label}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Weather &amp; Emergency Alerts</h3>
      <label className="flex cursor-pointer items-start gap-3">
        <Checkbox
          checked={draft.enabled}
          onCheckedChange={(checked) => void save({ enabled: checked === true })}
          aria-label="Watch official alerts for my area"
          className="mt-0.5"
        />
        <div>
          <span className="text-sm">Watch official alerts for my area</span>
          <p className="text-[0.8125rem] text-muted-foreground">
            Checks the National Weather Service every minute, and USGS and NOAA if you pick them
            below. US only. Do not rely on this alone: it needs the internet, this server and your
            radio to all be working. Keep phone alerts or a weather radio.
          </p>
        </div>
      </label>

      {draft.enabled && (
        <div className="space-y-4 pl-7">
          <CountyPicker
            counties={draft.counties}
            onChange={(counties) => void save({ counties })}
          />

          <div className="space-y-2">
            <p className="text-sm font-medium">Alert me about</p>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="area-alerts-weather">Weather</Label>
              <select
                id="area-alerts-weather"
                className={SELECT_CLASS}
                value={draft.weather}
                onChange={(e) =>
                  void save({ weather: e.target.value as AreaAlertSettings['weather'] })
                }
              >
                <option value="off">Off</option>
                <option value="warnings">Warnings (happening or about to)</option>
                <option value="watches">Warnings and watches (possible)</option>
                <option value="all">Everything, advisories included</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="area-alerts-quake">Earthquakes nearby</Label>
              <select
                id="area-alerts-quake"
                className={SELECT_CLASS}
                value={draft.earthquake_magnitude ?? ''}
                onChange={(e) =>
                  void save({
                    earthquake_magnitude: e.target.value ? Number(e.target.value) : null,
                  })
                }
              >
                <option value="">Off</option>
                {[3, 4, 5].map((magnitude) => (
                  <option key={magnitude} value={magnitude}>
                    Magnitude {magnitude} and up
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted-foreground">within about 190 miles</span>
            </div>
            {check(
              'emergencies',
              'Emergencies',
              'AMBER and Blue alerts, evacuations, shelter in place, hazardous materials, 911 outages, when officials send them through the National Weather Service.'
            )}
            {check(
              'space_weather',
              'Strong space weather',
              'Geomagnetic storms and radio blackouts of level 3 and up, which can upset radio and GPS.'
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Send alerts to</p>
            {check(
              'notify_me',
              'My notifications',
              'Every device with Web Push on, and integrations with monitor alerts on. The most dangerous ones come through quiet hours; the rest wait for morning.'
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="area-alerts-channel">A channel</Label>
              <select
                id="area-alerts-channel"
                className={SELECT_CLASS}
                value={draft.channel_key ?? ''}
                onChange={(e) => void save({ channel_key: e.target.value || null })}
              >
                <option value="">None</option>
                {channels.map((channel) => (
                  <option key={channel.key} value={channel.key}>
                    {channel.name}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">
              Everyone on the channel gets these, each once. Routine ones stop at 10 an hour,
              dangerous ones at 20. Ask before using a channel others share.
            </p>
            <TestButtons channelName={channels.find((c) => c.key === draft.channel_key)?.name} />
          </div>

          <RecentAlerts />
        </div>
      )}
    </div>
  );
}

function CountyPicker({
  counties,
  onChange,
}: {
  counties: AreaCounty[];
  onChange: (counties: AreaCounty[]) => void;
}) {
  const [state, setState] = useState(counties[0]?.id.slice(0, 2) ?? '');
  const [choices, setChoices] = useState<AreaCounty[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setChoices([]);
    setFailed(false);
    if (!state) return;
    let cancelled = false;
    api.getAreaCounties(state).then(
      (found) => !cancelled && setChoices(found),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [state, attempt]);

  const chosen = new Set(counties.map((county) => county.id));
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Counties</p>
      {counties.length === 0 ? (
        <p className="text-xs text-warning">Pick at least one county to get alerts.</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {counties.map((county) => (
            <li
              key={county.id}
              className="flex items-center gap-1 rounded-full border border-border bg-muted py-0.5 pl-2.5 pr-1 text-xs"
            >
              {county.name}, {county.id.slice(0, 2)}
              <button
                type="button"
                aria-label={`Remove ${county.name}`}
                className="rounded-full p-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onChange(counties.filter((other) => other.id !== county.id))}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="State"
          className={SELECT_CLASS}
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          <option value="">State</option>
          {STATES.map((code) => (
            <option key={code}>{code}</option>
          ))}
        </select>
        <select
          aria-label="Add a county"
          className={SELECT_CLASS}
          value=""
          disabled={choices.length === 0 || counties.length >= MAX_COUNTIES}
          onChange={(e) => {
            const county = choices.find((choice) => choice.id === e.target.value);
            if (county) onChange([...counties, county]);
          }}
        >
          <option value="">Add a county…</option>
          {choices
            .filter((choice) => !chosen.has(choice.id))
            .map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
        </select>
      </div>
      {failed && (
        <p className="text-xs text-destructive" role="alert">
          Could not load the counties.{' '}
          <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}

function TestButtons({ channelName }: { channelName?: string }) {
  const [sending, setSending] = useState(false);
  const send = async (target: 'me' | 'channel') => {
    setSending(true);
    try {
      await api.sendAreaAlertTest(target);
      toast.success('Test sent');
    } catch (err) {
      toast.error('Test not sent', { description: errorText(err) });
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={sending} onClick={() => void send('me')}>
        Test my notifications
      </Button>
      {channelName && (
        <Button variant="outline" size="sm" disabled={sending} onClick={() => void send('channel')}>
          Send a test to {channelName}
        </Button>
      )}
    </div>
  );
}

function RecentAlerts() {
  const [status, setStatus] = useState<AreaAlertStatus | null>(null);
  const load = useCallback(() => {
    api.getAreaAlerts().then(setStatus, () => {});
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  if (!status) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Recent alerts</p>
      <p className={`text-xs ${status.error ? 'text-destructive' : 'text-muted-foreground'}`}>
        {status.error
          ? `${status.error}. Trying again every minute.`
          : status.last_ok
            ? `Last checked ${formatShortAgo(status.last_ok)}.`
            : 'Not checked yet. The first check comes within a minute or two.'}
      </p>
      {status.recent.length > 0 && (
        <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
          {status.recent.map((alert) => (
            <li key={alert.key}>
              <span className="line-clamp-3 break-words">{alert.text}</span>
              <span className="text-xs text-muted-foreground">
                {[
                  formatShortAgo(alert.found_at),
                  !alert.announced && 'already in force, not announced',
                  alert.channel_state && CHANNEL_STATES[alert.channel_state],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
