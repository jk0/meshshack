import { useState, useEffect, useRef } from 'react';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Button } from '../ui/button';
import { Separator } from '../ui/separator';
import { toast } from '../ui/sonner';
import { api } from '../../api';
import { formatTime } from '../../utils/messageParser';
import { lppDisplayUnit } from '../repeater/repeaterPaneShared';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import { BulkDeleteContactsModal } from './BulkDeleteContactsModal';
import { FavoriteAlertsSetting } from './FavoriteAlertsSetting';
import { AreaAlertsSetting } from './AreaAlertsSetting';
import { FileHostSetting } from './FileHostSetting';
import { DigestSetting } from './DigestSetting';
import { QuietHoursSetting } from './QuietHoursSetting';
import { QuickRepliesEditor } from './QuickRepliesEditor';
import { WatchWordsEditor } from './WatchWordsEditor';
import type {
  AppSettings,
  AppSettingsUpdate,
  Channel,
  Contact,
  TelemetryHistoryEntry,
  TelemetrySchedule,
} from '../../types';

const LLM_PROVIDERS: Record<
  AppSettings['llm_provider'],
  { label: string; url: string; model: string }
> = {
  ollama: { label: 'Ollama', url: 'http://localhost:11434', model: 'phi3:mini' },
  openai: { label: 'OpenAI or compatible', url: 'https://api.openai.com/v1', model: 'gpt-5-mini' },
  anthropic: { label: 'Anthropic', url: 'https://api.anthropic.com', model: 'claude-opus-5-5' },
};

export function SettingsRadioAppSection({
  appSettings,
  onSaveAppSettings,
  blockedKeys = [],
  blockedNames = [],
  onToggleBlockedKey,
  onToggleBlockedName,
  contacts = [],
  channels = [],
  onBulkDeleteContacts,
  trackedTelemetryRepeaters = [],
  onToggleTrackedTelemetry,
  trackedTelemetryContacts = [],
  onToggleTrackedTelemetryContact,
  className,
}: {
  appSettings: AppSettings;
  onSaveAppSettings: (update: AppSettingsUpdate) => Promise<void>;
  blockedKeys?: string[];
  blockedNames?: string[];
  onToggleBlockedKey?: (key: string) => void;
  onToggleBlockedName?: (name: string) => void;
  contacts?: Contact[];
  channels?: Channel[];
  onBulkDeleteContacts?: (deletedKeys: string[]) => void;
  trackedTelemetryRepeaters?: string[];
  onToggleTrackedTelemetry?: (publicKey: string) => Promise<void>;
  trackedTelemetryContacts?: string[];
  onToggleTrackedTelemetryContact?: (publicKey: string) => Promise<void>;
  className?: string;
}) {
  const { distanceUnit } = useDistanceUnit();
  const [discoveryBlockedTypes, setDiscoveryBlockedTypes] = useState<number[]>([]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  const [latestTelemetry, setLatestTelemetry] = useState<
    Record<string, TelemetryHistoryEntry | null>
  >({});

  const [latestContactTelemetry, setLatestContactTelemetry] = useState<
    Record<string, TelemetryHistoryEntry | null>
  >({});

  // By content: every settings refresh brings new arrays with the same keys.
  const trackedTelemetryRepeatersKey = trackedTelemetryRepeaters.join(',');
  const trackedTelemetryContactsKey = trackedTelemetryContacts.join(',');

  const [schedule, setSchedule] = useState<TelemetrySchedule | null>(null);
  const [intervalDraft, setIntervalDraft] = useState<number>(appSettings.telemetry_interval_hours);
  const [ollamaUrlDraft, setOllamaUrlDraft] = useState(appSettings.ollama_base_url);
  const [ollamaModelDraft, setOllamaModelDraft] = useState(appSettings.ollama_model);
  const [corescopeDraft, setCorescopeDraft] = useState(appSettings.reach_corescope_url);
  const [llmKeyDraft, setLlmKeyDraft] = useState('');
  const llmProvider = LLM_PROVIDERS[appSettings.llm_provider] ?? LLM_PROVIDERS.ollama;

  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  // One effect per setting: saving one must not reset what is typed in another.
  useEffect(
    () => setDiscoveryBlockedTypes(appSettings.discovery_blocked_types ?? []),
    [appSettings.discovery_blocked_types]
  );
  useEffect(
    () => setIntervalDraft(appSettings.telemetry_interval_hours),
    [appSettings.telemetry_interval_hours]
  );
  useEffect(() => setOllamaUrlDraft(appSettings.ollama_base_url), [appSettings.ollama_base_url]);
  useEffect(() => setOllamaModelDraft(appSettings.ollama_model), [appSettings.ollama_model]);
  useEffect(
    () => setCorescopeDraft(appSettings.reach_corescope_url),
    [appSettings.reach_corescope_url]
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getTelemetrySchedule()
      .then((s) => {
        if (!cancelled) setSchedule(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    trackedTelemetryRepeaters.length,
    trackedTelemetryContacts.length,
    appSettings.telemetry_interval_hours,
    appSettings.telemetry_routed_hourly,
  ]);

  useEffect(() => {
    if (!trackedTelemetryRepeatersKey) return;
    let cancelled = false;
    const fetches = trackedTelemetryRepeatersKey.split(',').map((key) =>
      api.repeaterTelemetryHistory(key).then(
        (history) => [key, history.length > 0 ? history[history.length - 1] : null] as const,
        () => [key, null] as const
      )
    );
    Promise.all(fetches).then((entries) => {
      if (cancelled) return;
      setLatestTelemetry(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [trackedTelemetryRepeatersKey]);

  useEffect(() => {
    if (!trackedTelemetryContactsKey) return;
    let cancelled = false;
    const fetches = trackedTelemetryContactsKey.split(',').map((key) =>
      api.contactTelemetryHistory(key).then(
        (history) => [key, history.length > 0 ? history[history.length - 1] : null] as const,
        () => [key, null] as const
      )
    );
    Promise.all(fetches).then((entries) => {
      if (cancelled) return;
      setLatestContactTelemetry(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [trackedTelemetryContactsKey]);

  const persistAppSettings = (update: AppSettingsUpdate, revert: () => void): Promise<void> => {
    const chained = saveChainRef.current.then(async () => {
      try {
        await onSaveAppSettings(update);
      } catch (err) {
        console.error('Failed to save radio-app settings:', err);
        revert();
        toast.error('Failed to save setting', {
          description: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    });
    saveChainRef.current = chained;
    return chained;
  };

  return (
    <div className={className}>
      <WatchWordsEditor
        words={appSettings.watch_words ?? []}
        onSave={(watch_words) => onSaveAppSettings({ watch_words })}
      />

      <label className="flex items-start gap-3 cursor-pointer">
        <Checkbox
          checked={appSettings.push_mentions === true}
          onCheckedChange={(checked) => {
            const on = checked === true;
            // An open tab can show these too, once the browser allows it.
            if (on && typeof window !== 'undefined' && 'Notification' in window) {
              if (window.Notification.permission === 'default') {
                void window.Notification.requestPermission();
              }
            }
            void persistAppSettings({ push_mentions: on }, () => {});
          }}
          aria-label="Notify me of mentions and DMs"
          className="mt-0.5"
        />
        <div>
          <span className="text-sm">Notify me of mentions and DMs</span>
          <p className="text-[0.8125rem] text-muted-foreground">
            Notify for every direct message from a person, and for any message containing @[your
            name] or a watch word in any channel or room, muted channels included. No need to turn
            on each conversation&apos;s bell. Phones and closed browsers get a Web Push (subscribe
            under Local Configuration &gt; Web Push Notifications); an open tab shows a desktop
            notification once this browser allows notifications.
          </p>
        </div>
      </label>

      <Separator />

      <QuietHoursSetting
        quietHours={appSettings.quiet_hours}
        onSave={(quiet_hours) => onSaveAppSettings({ quiet_hours })}
      />

      <Separator />

      <DigestSetting
        digest={appSettings.digest}
        onSave={(digest) => onSaveAppSettings({ digest })}
      />

      <Separator />

      <QuickRepliesEditor
        replies={appSettings.quick_replies ?? []}
        onSave={(quick_replies) => onSaveAppSettings({ quick_replies })}
      />

      <Separator />

      <FileHostSetting
        host={appSettings.file_host}
        onSave={(file_host) => onSaveAppSettings({ file_host })}
      />

      <Separator />

      <AreaAlertsSetting
        settings={appSettings.area_alerts}
        channels={channels}
        onSave={(area_alerts) => onSaveAppSettings({ area_alerts })}
      />

      <Separator />

      <FavoriteAlertsSetting
        hours={appSettings.favorite_quiet_hours ?? 24}
        onSave={(favorite_quiet_hours) => onSaveAppSettings({ favorite_quiet_hours })}
      />

      <Separator />

      {/* ── Tracked Repeater Telemetry ── */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Tracked Repeater Telemetry</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Repeaters opted into automatic telemetry collection are polled on a scheduled interval. To
          limit mesh traffic, the app caps telemetry at 24 checks per day across all tracked
          repeaters — so fewer tracked repeaters allows shorter intervals, and more tracked
          repeaters forces longer ones. Up to {schedule?.max_tracked ?? 8} repeaters may be tracked
          at once ({trackedTelemetryRepeaters.length} / {schedule?.max_tracked ?? 8} slots used).
        </p>

        <div className="space-y-1.5">
          <Label htmlFor="telemetry-interval" className="text-sm">
            Collection interval
          </Label>
          <div className="flex items-center gap-2">
            <select
              id="telemetry-interval"
              value={intervalDraft}
              onChange={(e) => {
                const nextValue = Number(e.target.value);
                if (!Number.isFinite(nextValue) || nextValue === intervalDraft) return;
                const prevValue = intervalDraft;
                setIntervalDraft(nextValue);
                void persistAppSettings({ telemetry_interval_hours: nextValue }, () =>
                  setIntervalDraft(prevValue)
                );
              }}
              className="h-9 px-3 rounded-md border border-input bg-background text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            >
              {(schedule?.options ?? [1, 2, 3, 4, 6, 8, 12, 24]).map((hrs) => (
                <option key={hrs} value={hrs}>
                  Every {hrs} hour{hrs === 1 ? '' : 's'} ({Math.floor(24 / hrs)} check
                  {Math.floor(24 / hrs) === 1 ? '' : 's'}/day)
                </option>
              ))}
            </select>
          </div>
          {schedule && schedule.effective_hours !== schedule.preferred_hours && (
            <p className="text-xs text-warning">
              Saved preference is {schedule.preferred_hours} hour
              {schedule.preferred_hours === 1 ? '' : 's'}, but the scheduler is using{' '}
              {schedule.effective_hours} hours because {schedule.tracked_count} repeater
              {schedule.tracked_count === 1 ? '' : 's'}{' '}
              {schedule.tracked_count === 1 ? 'is' : 'are'} tracked. Your preference will be
              restored if you drop back to a supported count.
            </p>
          )}
        </div>

        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={appSettings.telemetry_routed_hourly}
            onChange={() => {
              const next = !appSettings.telemetry_routed_hourly;
              void persistAppSettings({ telemetry_routed_hourly: next }, () => {});
            }}
            className="w-4 h-4 rounded border-input accent-primary mt-0.5"
          />
          <div>
            <span className="text-sm">Poll direct/routed-path repeaters hourly</span>
            <p className="text-[0.8125rem] text-muted-foreground">
              When enabled, tracked repeaters with a direct or routed path (not flood) are polled
              every hour instead of on the scheduled interval above. Flood-only repeaters still
              follow the normal schedule.
            </p>
          </div>
        </label>

        {schedule?.next_run_at != null && (
          <p className="text-xs text-muted-foreground">
            {schedule.routed_hourly ? 'Next flood run at' : 'Next run at'}{' '}
            {formatTime(schedule.next_run_at)} (UTC top of hour).
          </p>
        )}
        {schedule?.next_routed_run_at != null && (
          <p className="text-xs text-muted-foreground">
            Next direct/routed run at {formatTime(schedule.next_routed_run_at)} (UTC top of hour).
          </p>
        )}

        {trackedTelemetryRepeaters.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">
            No repeaters are being tracked. Enable tracking from a repeater's dashboard.
          </p>
        ) : (
          <div className="space-y-2">
            {trackedTelemetryRepeaters.map((key) => {
              const contact = contacts.find((c) => c.public_key === key);
              const displayName = contact?.name ?? key.slice(0, 12);
              const routeSource = contact?.effective_route_source ?? 'flood';
              const hasRealPath =
                contact?.effective_route != null && contact.effective_route.path_len >= 0;
              const routeLabel = !hasRealPath
                ? 'flood'
                : routeSource === 'override'
                  ? 'routed'
                  : routeSource === 'direct'
                    ? 'direct'
                    : 'flood';
              const routeColor = hasRealPath
                ? 'text-primary bg-primary/10'
                : 'text-muted-foreground bg-muted';
              const snap = latestTelemetry[key];
              const d = snap?.data;
              return (
                <div key={key} className="rounded-md border border-border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <span className="text-sm truncate block">{displayName}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.625rem] text-muted-foreground font-mono">
                          {key.slice(0, 12)}
                        </span>
                        <span
                          className={`text-[0.625rem] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded font-medium ${routeColor}`}
                        >
                          {routeLabel}
                        </span>
                      </div>
                    </div>
                    {onToggleTrackedTelemetry && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onToggleTrackedTelemetry(key)}
                        className="h-7 text-xs flex-shrink-0 text-destructive hover:text-destructive"
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  {d ? (
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.625rem] text-muted-foreground">
                      <span>{d.battery_volts?.toFixed(2)}V</span>
                      <span>noise {d.noise_floor_dbm} dBm</span>
                      <span>
                        rx {d.packets_received != null ? d.packets_received.toLocaleString() : '?'}
                      </span>
                      <span>
                        tx {d.packets_sent != null ? d.packets_sent.toLocaleString() : '?'}
                      </span>
                      {d.lpp_sensors?.map((s) => {
                        if (typeof s.value !== 'number') return null;
                        const display = lppDisplayUnit(s.type_name, s.value, distanceUnit);
                        const val =
                          typeof display.value === 'number'
                            ? display.value % 1 === 0
                              ? display.value
                              : display.value.toFixed(1)
                            : display.value;
                        const label = s.type_name.charAt(0).toUpperCase() + s.type_name.slice(1);
                        return (
                          <span key={`${s.type_name}-${s.channel}`}>
                            {label} {val}
                            {display.unit ? ` ${display.unit}` : ''}
                          </span>
                        );
                      })}
                      <span className="ml-auto">checked {formatTime(snap.timestamp)}</span>
                    </div>
                  ) : snap === null ? (
                    <div className="mt-1 text-[0.625rem] text-muted-foreground italic">
                      No telemetry recorded yet
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Separator />

      {/* ── Tracked Contact Telemetry ── */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Tracked Contact Telemetry</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Non-repeater contacts (companions, rooms, sensors) can also be tracked for periodic LPP
          telemetry collection (battery, sensors, GPS). Up to 8 contacts may be tracked. The daily
          check ceiling is shared with tracked repeaters — adding contacts may clamp the interval
          upward.
        </p>

        {trackedTelemetryContacts.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">
            No contacts are being tracked. Enable tracking from a contact&apos;s info pane.
          </p>
        ) : (
          <div className="space-y-2">
            {trackedTelemetryContacts.map((key) => {
              const contact = contacts.find((c) => c.public_key === key);
              const displayName = contact?.name ?? key.slice(0, 12);
              const routeSource = contact?.effective_route_source ?? 'flood';
              const hasRealPath =
                contact?.effective_route != null && contact.effective_route.path_len >= 0;
              const routeLabel = !hasRealPath
                ? 'flood'
                : routeSource === 'override'
                  ? 'routed'
                  : routeSource === 'direct'
                    ? 'direct'
                    : 'flood';
              const routeColor = hasRealPath
                ? 'text-primary bg-primary/10'
                : 'text-muted-foreground bg-muted';
              const snap = latestContactTelemetry[key];
              const d = snap?.data;
              return (
                <div key={key} className="rounded-md border border-border px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <span className="text-sm truncate block">{displayName}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[0.625rem] text-muted-foreground font-mono">
                          {key.slice(0, 12)}
                        </span>
                        <span
                          className={`text-[0.625rem] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded font-medium ${routeColor}`}
                        >
                          {routeLabel}
                        </span>
                      </div>
                    </div>
                    {onToggleTrackedTelemetryContact && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onToggleTrackedTelemetryContact(key)}
                        className="h-7 text-xs flex-shrink-0 text-destructive hover:text-destructive"
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                  {d ? (
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.625rem] text-muted-foreground">
                      {d.lpp_sensors?.map((s) => {
                        if (typeof s.value !== 'number') return null;
                        const display = lppDisplayUnit(s.type_name, s.value, distanceUnit);
                        const val =
                          typeof display.value === 'number'
                            ? display.value % 1 === 0
                              ? display.value
                              : display.value.toFixed(1)
                            : display.value;
                        const label = s.type_name.charAt(0).toUpperCase() + s.type_name.slice(1);
                        return (
                          <span key={`${s.type_name}-${s.channel}`}>
                            {label} {val}
                            {display.unit ? ` ${display.unit}` : ''}
                          </span>
                        );
                      })}
                      <span className="ml-auto">checked {formatTime(snap.timestamp)}</span>
                    </div>
                  ) : snap === null ? (
                    <div className="mt-1 text-[0.625rem] text-muted-foreground italic">
                      No telemetry recorded yet
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Separator />

      {/* ── Unread Summaries ── */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Unread Channel Summaries</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Opening a channel with unread messages can show a short catch-up summary, written by a
          model on an Ollama server you run, OpenAI or a compatible API, or Anthropic. The MeshShack
          server makes the call, so the address below must be reachable from the server rather than
          from this browser. Off by default; your channel messages are sent to that provider when it
          is on.
        </p>

        <div className="flex items-start gap-3">
          <Checkbox
            id="ollama-enabled"
            checked={appSettings.ollama_enabled}
            onCheckedChange={(checked) => {
              void persistAppSettings({ ollama_enabled: checked === true }, () => {});
            }}
            className="mt-0.5"
          />
          <Label htmlFor="ollama-enabled" className="font-normal">
            Summarize unread messages when opening a channel
          </Label>
        </div>

        <div className="space-y-2">
          <Label htmlFor="llm-provider">Provider</Label>
          <select
            id="llm-provider"
            value={appSettings.llm_provider}
            onChange={(e) => {
              const next = e.target.value as AppSettings['llm_provider'];
              void persistAppSettings(
                { llm_provider: next, ollama_base_url: LLM_PROVIDERS[next].url },
                () => {}
              );
            }}
            className="h-9 w-full px-3 rounded-md border border-input bg-background text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          >
            {Object.entries(LLM_PROVIDERS).map(([value, p]) => (
              <option key={value} value={value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="ollama-base-url">Server URL</Label>
          <Input
            id="ollama-base-url"
            value={ollamaUrlDraft}
            spellCheck={false}
            placeholder={llmProvider.url}
            onChange={(e) => setOllamaUrlDraft(e.target.value)}
            onBlur={() => {
              const next = ollamaUrlDraft.trim();
              if (next === appSettings.ollama_base_url) return;
              void persistAppSettings({ ollama_base_url: next }, () =>
                setOllamaUrlDraft(appSettings.ollama_base_url)
              );
            }}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="llm-api-key">API key</Label>
          <div className="flex gap-2">
            <Input
              id="llm-api-key"
              type="password"
              autoComplete="off"
              value={llmKeyDraft}
              placeholder={appSettings.llm_api_key_set ? 'Key saved' : 'Not needed for Ollama'}
              onChange={(e) => setLlmKeyDraft(e.target.value)}
              onBlur={() => {
                const next = llmKeyDraft.trim();
                if (!next) return;
                void persistAppSettings({ llm_api_key: next }, () => setLlmKeyDraft(next));
                setLlmKeyDraft('');
              }}
            />
            {appSettings.llm_api_key_set && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void persistAppSettings({ llm_api_key: '' }, () => {})}
              >
                Clear key
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="ollama-model">Model</Label>
          <Input
            id="ollama-model"
            value={ollamaModelDraft}
            spellCheck={false}
            placeholder={llmProvider.model}
            onChange={(e) => setOllamaModelDraft(e.target.value)}
            onBlur={() => {
              const next = ollamaModelDraft.trim();
              if (next === appSettings.ollama_model) return;
              void persistAppSettings({ ollama_model: next }, () =>
                setOllamaModelDraft(appSettings.ollama_model)
              );
            }}
          />
          <p className="text-[0.8125rem] text-muted-foreground">
            For Ollama, a model you have already pulled, named as{' '}
            <code className="text-xs">ollama list</code> shows it. Small models are enough for a few
            sentences. Summaries stay off until this is set.
          </p>
        </div>
      </div>

      <Separator />

      {/* ── Check Reach ── */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Check Reach</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Adds a Check Reach button to the message path view. It asks public packet collectors how
          many internet-connected observers heard a message, in which regions, and over how many
          hops. Only the packet hash is sent, and only when you press the button. Coverage depends
          on observers near you.
        </p>

        <div className="flex items-start gap-3">
          <Checkbox
            id="reach-analyzer"
            checked={appSettings.reach_analyzer}
            onCheckedChange={(checked) => {
              void persistAppSettings({ reach_analyzer: checked === true }, () => {});
            }}
            className="mt-0.5"
          />
          <Label htmlFor="reach-analyzer" className="font-normal">
            Use MeshCore Analyzer (meshcore-analyzer.eu)
          </Label>
        </div>

        <div className="space-y-2">
          <Label htmlFor="reach-corescope-url">CoreScope server URL</Label>
          <Input
            id="reach-corescope-url"
            value={corescopeDraft}
            spellCheck={false}
            placeholder="Leave empty to skip CoreScope"
            onChange={(e) => setCorescopeDraft(e.target.value)}
            onBlur={() => {
              const next = corescopeDraft.trim();
              if (next === appSettings.reach_corescope_url) return;
              void persistAppSettings({ reach_corescope_url: next }, () =>
                setCorescopeDraft(appSettings.reach_corescope_url)
              );
            }}
          />
        </div>
      </div>

      <Separator />

      {/* ── Contact Management ── */}
      <div className="space-y-5">
        <h3 className="text-base font-semibold tracking-tight">Contact Management</h3>

        <div className="space-y-3">
          <h4 className="text-sm font-semibold">Block Discovery of New Node Types</h4>
          <p className="text-[0.8125rem] text-muted-foreground">
            Checked types will be ignored when heard via advertisement. Existing contacts of these
            types are still updated. This does not affect contacts added manually or via DM.
          </p>
          <div className="space-y-1.5">
            {(
              [
                [1, 'Block clients'],
                [2, 'Block repeaters'],
                [3, 'Block room servers'],
                [4, 'Block sensors'],
              ] as const
            ).map(([typeCode, label]) => {
              const checked = discoveryBlockedTypes.includes(typeCode);
              return (
                <label key={typeCode} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const prev = discoveryBlockedTypes;
                      const next = checked
                        ? prev.filter((t) => t !== typeCode)
                        : [...prev, typeCode];
                      setDiscoveryBlockedTypes(next);
                      void persistAppSettings({ discovery_blocked_types: next }, () =>
                        setDiscoveryBlockedTypes(prev)
                      );
                    }}
                    className="rounded border-input"
                  />
                  {label}
                </label>
              );
            })}
          </div>
          {discoveryBlockedTypes.length > 0 && (
            <p className="text-xs text-warning">
              New{' '}
              {discoveryBlockedTypes
                .map((t) =>
                  t === 1 ? 'clients' : t === 2 ? 'repeaters' : t === 3 ? 'room servers' : 'sensors'
                )
                .join(', ')}{' '}
              heard via advertisement will not be added to your contact list.
            </p>
          )}
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-semibold">Blocked Contacts</h4>
          <p className="text-[0.8125rem] text-muted-foreground">
            Blocked contacts are hidden from the sidebar. Blocking only hides messages from the UI —
            MQTT forwarding and bot responses are not affected. Messages are still stored and will
            reappear if unblocked.
          </p>

          {blockedKeys.length === 0 && blockedNames.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">
              No blocked contacts. Block contacts from their info pane, viewed by clicking their
              avatar in any channel, or their name within the top status bar with the conversation
              open.
            </p>
          ) : (
            <div className="space-y-2">
              {blockedKeys.length > 0 && (
                <div>
                  <span className="text-xs text-muted-foreground font-medium">Blocked Keys</span>
                  <div className="mt-1 space-y-1">
                    {blockedKeys.map((key) => (
                      <div key={key} className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono truncate flex-1">{key}</span>
                        {onToggleBlockedKey && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onToggleBlockedKey(key)}
                            className="h-7 text-xs flex-shrink-0"
                          >
                            Unblock
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {blockedNames.length > 0 && (
                <div>
                  <span className="text-xs text-muted-foreground font-medium">Blocked Names</span>
                  <div className="mt-1 space-y-1">
                    {blockedNames.map((name) => (
                      <div key={name} className="flex items-center justify-between gap-2">
                        <span className="text-sm truncate flex-1">{name}</span>
                        {onToggleBlockedName && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onToggleBlockedName(name)}
                            className="h-7 text-xs flex-shrink-0"
                          >
                            Unblock
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-semibold">Bulk Delete Contacts</h4>
          <p className="text-[0.8125rem] text-muted-foreground">
            Remove multiple contacts or repeaters at once. Useful for cleaning up spam or unwanted
            nodes. Message history will be preserved.
          </p>
          <Button variant="outline" className="w-full" onClick={() => setBulkDeleteOpen(true)}>
            Open Bulk Delete
          </Button>
          <BulkDeleteContactsModal
            open={bulkDeleteOpen}
            onClose={() => setBulkDeleteOpen(false)}
            contacts={contacts}
            onDeleted={(keys) => onBulkDeleteContacts?.(keys)}
          />
        </div>
      </div>
    </div>
  );
}
