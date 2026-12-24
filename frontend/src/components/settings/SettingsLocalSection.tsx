import { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { usePreferenceSync } from '../../utils/livePreferences';
import { toast } from '../ui/sonner';
import { usePush } from '../../contexts/PushSubscriptionContext';
import type { Channel, Contact } from '../../types';
import { getContactDisplayName } from '../../utils/pubkey';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Separator } from '../ui/separator';
import { cn } from '../../lib/utils';
import {
  captureLastViewedConversationFromHash,
  getReopenLastConversationEnabled,
  setReopenLastConversationEnabled,
} from '../../utils/lastViewedConversation';
import { getLocalLabel, setLocalLabel, type LocalLabel } from '../../utils/localLabel';
import { DISTANCE_UNIT_LABELS, DISTANCE_UNITS } from '../../utils/distanceUnits';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import { useRichPayloads } from '../../contexts/RichPayloadContext';
import { usePathHopWidth } from '../../contexts/PathHopWidthContext';
import {
  DEFAULT_FONT_SCALE,
  FONT_SCALE_SLIDER_STEP,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  getSavedFontScale,
  setSavedFontScale,
} from '../../utils/fontScale';
import { getAutoFocusInputEnabled, setAutoFocusInputEnabled } from '../../utils/autoFocusInput';
import {
  getTextReplaceEnabled,
  setTextReplaceEnabled as saveTextReplaceEnabled,
  getTextReplaceMapJson,
  setTextReplaceMapJson,
  DEFAULT_MAP_JSON,
} from '../../utils/textReplace';
import {
  BATTERY_DISPLAY_CHANGE_EVENT,
  getShowBatteryPercent,
  setShowBatteryPercent as saveBatteryPercent,
  getShowBatteryVoltage,
  setShowBatteryVoltage as saveBatteryVoltage,
} from '../../utils/batteryDisplay';
import {
  REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT,
  REPEATER_POWER_MODES,
  type RepeaterPowerMode,
  getRepeaterPowerMode,
  setRepeaterPowerMode as saveRepeaterPowerMode,
  getShowRepeaterTemperature,
  setShowRepeaterTemperature as saveRepeaterTemperature,
} from '../../utils/repeaterSidebarTelemetry';
import {
  STATUS_DOT_PULSE_CHANGE_EVENT,
  getStatusDotPulseEnabled,
  setStatusDotPulseEnabled as saveStatusDotPulse,
} from '../../utils/statusDotPulse';

/** Resolve a state key like "contact-abc123" or "channel-def456" to a display name. */
function resolveConversationName(
  stateKey: string,
  contacts: Contact[],
  channels: Channel[]
): string {
  if (stateKey.startsWith('contact-')) {
    const pubkey = stateKey.slice('contact-'.length);
    const contact = contacts.find((c) => c.public_key === pubkey);
    return contact ? getContactDisplayName(contact.name, contact.public_key) : pubkey.slice(0, 12);
  }
  if (stateKey.startsWith('channel-')) {
    const key = stateKey.slice('channel-'.length);
    const channel = channels.find((c) => c.key === key);
    if (channel?.name) return channel.name.startsWith('#') ? channel.name : `#${channel.name}`;
    return `#${key.slice(0, 12)}`;
  }
  return stateKey;
}

function PushDeviceManagement({
  contacts = [],
  channels = [],
}: {
  contacts?: Contact[];
  channels?: Channel[];
}) {
  const {
    isSupported,
    allSubscriptions,
    pushConversations,
    loading,
    subscribe,
    currentSubscriptionId,
    toggleConversation,
    deleteSubscription,
    testPush,
    refreshSubscriptions,
  } = usePush();

  useEffect(() => {
    refreshSubscriptions();
  }, [refreshSubscriptions]);

  if (!isSupported) {
    return (
      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Web Push Notifications</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          {window.isSecureContext
            ? /iPhone|iPad/i.test(navigator.userAgent) ||
              // An iPad says it is a Mac.
              (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
              ? 'On an iPhone or iPad, add MeshShack to the Home Screen first (Share, then Add to Home Screen) and open it from there.'
              : 'Push notifications are not supported by this browser.'
            : 'Web Push requires HTTPS. On a phone, the certificate usually has to be a trusted one, not self-signed.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-base font-semibold tracking-tight">Web Push Notifications</h3>
        <p className="text-[0.8125rem] text-muted-foreground">
          Receive notifications even when the browser is closed. Use the bell icon in any
          conversation header to enable push for that contact or channel, or subscribe this browser
          to receive notifications for all push-enabled conversations.
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">
          The set of channels or DMs that trigger push notifications are global per-install (i.e.
          all devices that register for Web Push will have the same set of channels/DMs that trigger
          notifications). Subscribing or unsubscribing a particular browser only controls whether
          that browser receives notifications for the configured set of channels/DMs.
        </p>
      </div>

      {!currentSubscriptionId && (
        <Button variant="outline" size="sm" onClick={() => void subscribe()} disabled={loading}>
          {loading ? 'Subscribing...' : 'Subscribe This Browser'}
        </Button>
      )}

      {pushConversations.length > 0 && (
        <div className="space-y-2">
          <span className="text-[0.625rem] font-mono uppercase tracking-wider text-muted-foreground font-medium">
            Push-enabled conversations
          </span>
          <div className="flex flex-wrap gap-1.5">
            {pushConversations.map((key) => (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-sm"
              >
                {resolveConversationName(key, contacts, channels)}
                <button
                  type="button"
                  onClick={() => void toggleConversation(key)}
                  className="rounded-full p-0.5 hover:bg-accent transition-colors"
                  title="Remove"
                  aria-label={`Remove ${resolveConversationName(key, contacts, channels)} from push`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      {allSubscriptions.length > 0 && (
        <div className="space-y-2">
          <span className="text-[0.625rem] font-mono uppercase tracking-wider text-muted-foreground font-medium">
            Registered Devices
          </span>
          <div className="mt-2 space-y-2">
            {allSubscriptions.map((sub) => (
              <div
                key={sub.id}
                className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span className="truncate text-sm font-medium">
                      {sub.label || 'Unknown device'}
                    </span>
                    {sub.id === currentSubscriptionId && (
                      <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[0.625rem] font-medium text-primary">
                        Current device
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {sub.last_success_at
                      ? `Last push: ${new Date(sub.last_success_at * 1000).toLocaleDateString()}`
                      : 'Never pushed'}
                    {sub.failure_count > 0 && ` · last ${sub.failure_count} not delivered`}
                  </span>
                </div>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-sm"
                    onClick={() => void testPush(sub.id)}
                  >
                    Test
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 text-sm text-destructive hover:text-destructive"
                    onClick={() => {
                      deleteSubscription(sub.id).then(
                        () => toast.success('Device removed'),
                        (err) =>
                          toast.error('Could not remove the device', {
                            description: err instanceof Error ? err.message : 'Unknown error',
                          })
                      );
                    }}
                  >
                    Unsubscribe this device
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const REPEATER_POWER_MODE_LABELS: Record<RepeaterPowerMode, string> = {
  off: 'Off',
  volts: 'Voltage',
  percent: 'Percentage',
};
export function SettingsLocalSection({
  onLocalLabelChange,
  contacts,
  channels,
  className,
}: {
  onLocalLabelChange?: (label: LocalLabel) => void;
  contacts?: Contact[];
  channels?: Channel[];
  className?: string;
}) {
  const { distanceUnit, setDistanceUnit } = useDistanceUnit();
  const { renderRichPayloads, setRenderRichPayloads, linkPreviews, setLinkPreviews } =
    useRichPayloads();
  const { showPathHopWidth, setShowPathHopWidth } = usePathHopWidth();
  const [reopenLastConversation, setReopenLastConversation] = useState(
    getReopenLastConversationEnabled
  );
  const [localLabelText, setLocalLabelText] = useState(() => getLocalLabel().text);
  const [localLabelColor, setLocalLabelColor] = useState(() => getLocalLabel().color);
  const [autoFocusInput, setAutoFocusInput] = useState(getAutoFocusInputEnabled);
  const [batteryPercent, setBatteryPercent] = useState(getShowBatteryPercent);
  const [batteryVoltage, setBatteryVoltage] = useState(getShowBatteryVoltage);
  const [repeaterPowerMode, setRepeaterPowerMode] = useState(getRepeaterPowerMode);
  const [repeaterTemperature, setRepeaterTemperature] = useState(getShowRepeaterTemperature);
  const [statusDotPulse, setStatusDotPulse] = useState(getStatusDotPulseEnabled);
  const [textReplaceEnabled, setTextReplaceEnabled] = useState(getTextReplaceEnabled);
  const [textReplaceJson, setTextReplaceJson] = useState(getTextReplaceMapJson);
  const [textReplaceError, setTextReplaceError] = useState<string | null>(null);
  const [fontScale, setFontScale] = useState(getSavedFontScale);
  const [fontScaleSlider, setFontScaleSlider] = useState(getSavedFontScale);
  const [fontScaleInput, setFontScaleInput] = useState(() => String(getSavedFontScale()));

  usePreferenceSync(() => {
    setReopenLastConversation(getReopenLastConversationEnabled());
    setLocalLabelText(getLocalLabel().text);
    setLocalLabelColor(getLocalLabel().color);
    setAutoFocusInput(getAutoFocusInputEnabled());
    setBatteryPercent(getShowBatteryPercent());
    setBatteryVoltage(getShowBatteryVoltage());
    setRepeaterPowerMode(getRepeaterPowerMode());
    setRepeaterTemperature(getShowRepeaterTemperature());
    setStatusDotPulse(getStatusDotPulseEnabled());
    setTextReplaceEnabled(getTextReplaceEnabled());
    setTextReplaceJson(getTextReplaceMapJson());
    setFontScale(getSavedFontScale());
    setFontScaleSlider(getSavedFontScale());
    setFontScaleInput(String(getSavedFontScale()));
  });

  const commitFontScale = (nextScale: number) => {
    const normalized = setSavedFontScale(nextScale);
    setFontScale(normalized);
    setFontScaleSlider(normalized);
    setFontScaleInput(String(normalized));
  };

  const restoreFontScaleInput = () => {
    setFontScaleInput(String(fontScale));
  };

  const handleSliderChange = (nextScale: number) => {
    setFontScaleSlider(nextScale);
    setFontScaleInput(String(nextScale));
  };

  const handleSliderCommit = (nextScale: number) => {
    commitFontScale(nextScale);
  };

  const handleToggleReopenLastConversation = (enabled: boolean) => {
    setReopenLastConversation(enabled);
    setReopenLastConversationEnabled(enabled);
    if (enabled) {
      captureLastViewedConversationFromHash();
    }
  };

  return (
    <div className={className}>
      <p className="text-[0.8125rem] text-muted-foreground">
        These settings are saved on the MeshShack server, so every browser and device you open it on
        shares them.
      </p>

      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">Local Label</h3>
        <div className="flex items-center gap-2">
          <Input
            value={localLabelText}
            onChange={(e) => {
              const text = e.target.value;
              setLocalLabelText(text);
              setLocalLabel(text, localLabelColor);
              onLocalLabelChange?.({ text, color: localLabelColor });
            }}
            placeholder="e.g. Home Base, Field Radio 2"
            aria-label="Local label text"
            className="flex-1"
          />
          <input
            type="color"
            value={localLabelColor}
            onChange={(e) => {
              const color = e.target.value;
              setLocalLabelColor(color);
              setLocalLabel(localLabelText, color);
              onLocalLabelChange?.({ text: localLabelText, color });
            }}
            aria-label="Local label color"
            className="w-10 h-9 rounded border border-input cursor-pointer bg-transparent p-0.5"
          />
        </div>
        <p className="text-[0.8125rem] text-muted-foreground">
          Display a colored banner at the top of the page to identify this instance.
        </p>
      </div>

      <Separator />

      <div className="space-y-3">
        <Label htmlFor="distance-units">Distance Units</Label>
        <select
          id="distance-units"
          value={distanceUnit}
          onChange={(event) =>
            setDistanceUnit(event.target.value as (typeof DISTANCE_UNITS)[number])
          }
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          {DISTANCE_UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {DISTANCE_UNIT_LABELS[unit]}
            </option>
          ))}
        </select>
        <p className="text-[0.8125rem] text-muted-foreground">
          Controls how distances are shown throughout the app.
        </p>
      </div>

      <Separator />

      <div className="space-y-3">
        <h3 className="text-base font-semibold tracking-tight">UI Tweaks</h3>

        <div className="space-y-2">
          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="reopen-last"
              checked={reopenLastConversation}
              onCheckedChange={(checked) => handleToggleReopenLastConversation(checked === true)}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="reopen-last">Reopen the Last Page</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                When the app starts again, go back to the page you had open on this device: a chat,
                the map, the visualizer or another page. Otherwise it opens the Public channel.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="auto-focus-input"
              checked={autoFocusInput}
              onCheckedChange={(checked) => {
                const v = checked === true;
                setAutoFocusInput(v);
                setAutoFocusInputEnabled(v);
              }}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="auto-focus-input">Auto-Focus Message Input</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Place the cursor in the message input when switching conversations. Desktop only.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="battery-percent"
              checked={batteryPercent}
              onCheckedChange={(checked) => {
                const v = checked === true;
                setBatteryPercent(v);
                saveBatteryPercent(v);
                window.dispatchEvent(new Event(BATTERY_DISPLAY_CHANGE_EVENT));
              }}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="battery-percent">Show Battery Percentage</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Display the radio&apos;s battery percentage in the status bar. Data updates every 60
                seconds and may take up to a minute to appear after connecting.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="battery-voltage"
              checked={batteryVoltage}
              onCheckedChange={(checked) => {
                const v = checked === true;
                setBatteryVoltage(v);
                saveBatteryVoltage(v);
                window.dispatchEvent(new Event(BATTERY_DISPLAY_CHANGE_EVENT));
              }}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="battery-voltage">Show Battery Voltage</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Display the radio&apos;s battery voltage in the status bar (in mV). Data updates
                every 60 seconds and may take up to a minute to appear after connecting.
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded-md border border-border/60 p-3">
            <Label htmlFor="repeater-sidebar-power">Repeater Power in Sidebar</Label>
            <select
              id="repeater-sidebar-power"
              value={repeaterPowerMode}
              onChange={(event) => {
                const mode = event.target.value as RepeaterPowerMode;
                setRepeaterPowerMode(mode);
                saveRepeaterPowerMode(mode);
                window.dispatchEvent(new Event(REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT));
              }}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              {REPEATER_POWER_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {REPEATER_POWER_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
            <p className="text-[0.8125rem] text-muted-foreground">
              Show the latest battery reading and its age next to repeaters that have telemetry
              monitoring turned on. Percentage applies to single-cell batteries; larger packs always
              show volts.
            </p>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="repeater-sidebar-temperature"
              checked={repeaterTemperature}
              onCheckedChange={(checked) => {
                const v = checked === true;
                setRepeaterTemperature(v);
                saveRepeaterTemperature(v);
                window.dispatchEvent(new Event(REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT));
              }}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="repeater-sidebar-temperature">Repeater Temperature in Sidebar</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Show the temperature sensor reading next to monitored repeaters, when the repeater
                reports one. Uses your distance unit setting for °C or °F.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="status-dot-pulse"
              checked={statusDotPulse}
              onCheckedChange={(checked) => {
                const v = checked === true;
                setStatusDotPulse(v);
                saveStatusDotPulse(v);
                window.dispatchEvent(new Event(STATUS_DOT_PULSE_CHANGE_EVENT));
              }}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="status-dot-pulse">Status Dot Glitters</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Flash the connection status dot in color as packets arrive: blue for channel, purple
                for DM, cyan for advert, dark green for other.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="render-rich-payloads"
              checked={renderRichPayloads}
              onCheckedChange={(checked) => setRenderRichPayloads(checked === true)}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="render-rich-payloads">
                Render MeshCore Open GIFs &amp; Reactions
              </Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                MeshCore Open clients send GIFs and emoji reactions as encoded text (e.g.{' '}
                <code className="text-[0.75rem]">g:abc123</code> or{' '}
                <code className="text-[0.75rem]">r:1a2b:05</code>). When enabled, these render as
                the GIF image or reaction emoji instead of the raw text. Reactions show generically
                (the emoji is not tied to a specific message), except on polls, which count them as
                votes. GIFs load from media.giphy.com, which reaches outside your local network and
                exposes your IP to Giphy — so this is off by default.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="link-previews"
              checked={linkPreviews}
              onCheckedChange={(checked) => setLinkPreviews(checked === true)}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="link-previews">Link Previews</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Show the title and description of a web page under a message that links to it. Your
                MeshShack server fetches the page when the message arrives, so whoever runs that
                site sees the server&apos;s address. Anyone on a channel can post a link, so this is
                off by default.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-md border border-border/60 p-3">
            <Checkbox
              id="show-path-hop-width"
              checked={showPathHopWidth}
              onCheckedChange={(checked) => setShowPathHopWidth(checked === true)}
              className="mt-0.5"
            />
            <div className="space-y-1">
              <Label htmlFor="show-path-hop-width">Show Path Hop Width</Label>
              <p className="text-[0.8125rem] text-muted-foreground">
                Append the per-hop identifier width to the hop-count badge on received messages —
                e.g. <code className="text-[0.75rem]">(2 · 2B)</code> for a 2-hop path with 2-byte
                hops. Direct (0-hop) messages show no width. Off by default.
              </p>
            </div>
          </div>

          <div className="rounded-md border border-border/60 p-3 space-y-2">
            <div className="flex items-start gap-3">
              <Checkbox
                id="text-replace"
                checked={textReplaceEnabled}
                onCheckedChange={(checked) => {
                  const v = checked === true;
                  setTextReplaceEnabled(v);
                  saveTextReplaceEnabled(v);
                }}
                className="mt-0.5"
              />
              <div className="space-y-1">
                <Label htmlFor="text-replace">Replace as you Type</Label>
                <p className="text-[0.8125rem] text-muted-foreground">
                  Automatically replace characters as you type in the message input. Define
                  replacements as a JSON object mapping source strings to their replacements.
                </p>
              </div>
            </div>
            {textReplaceEnabled && (
              <div className="space-y-2 pl-7">
                <textarea
                  value={textReplaceJson}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTextReplaceJson(val);
                    setTextReplaceError(setTextReplaceMapJson(val));
                  }}
                  spellCheck={false}
                  rows={10}
                  className={cn(
                    'w-full rounded-md border bg-background px-3 py-2 text-sm font-mono',
                    textReplaceError ? 'border-destructive' : 'border-input'
                  )}
                  aria-label="Text replacement map (JSON)"
                />
                {textReplaceError && (
                  <p className="text-xs text-destructive">
                    {textReplaceError} Changes are not saved until this is resolved.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setTextReplaceJson(DEFAULT_MAP_JSON);
                    setTextReplaceMapJson(DEFAULT_MAP_JSON);
                    setTextReplaceError(null);
                  }}
                  className="inline-flex h-8 items-center justify-center rounded-md border border-input px-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Reset to Default
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <Label htmlFor="font-scale-input">Relative Font Size</Label>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              type="range"
              min={MIN_FONT_SCALE}
              max={MAX_FONT_SCALE}
              step={FONT_SCALE_SLIDER_STEP}
              value={fontScaleSlider}
              onChange={(event) => handleSliderChange(Number(event.target.value))}
              onMouseUp={(event) => handleSliderCommit(Number(event.currentTarget.value))}
              onTouchEnd={(event) => handleSliderCommit(Number(event.currentTarget.value))}
              onKeyUp={(event) => handleSliderCommit(Number(event.currentTarget.value))}
              onBlur={(event) => handleSliderCommit(Number(event.currentTarget.value))}
              aria-label="Relative font size slider"
              className="w-full accent-primary sm:flex-1"
            />
            <div className="flex items-center gap-2 sm:w-40">
              <Input
                id="font-scale-input"
                type="number"
                inputMode="decimal"
                min={MIN_FONT_SCALE}
                max={MAX_FONT_SCALE}
                step="any"
                value={fontScaleInput}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setFontScaleInput(nextValue);

                  if (nextValue === '') {
                    return;
                  }

                  if (event.target.validity.valid && Number.isFinite(event.target.valueAsNumber)) {
                    commitFontScale(event.target.valueAsNumber);
                  }
                }}
                onBlur={() => {
                  const parsed = Number.parseFloat(fontScaleInput);
                  if (!Number.isFinite(parsed)) {
                    restoreFontScaleInput();
                    return;
                  }
                  commitFontScale(parsed);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') {
                    return;
                  }
                  event.preventDefault();
                  const parsed = Number.parseFloat(fontScaleInput);
                  if (!Number.isFinite(parsed)) {
                    restoreFontScaleInput();
                    return;
                  }
                  commitFontScale(parsed);
                }}
                aria-label="Relative font size percentage"
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            <button
              type="button"
              onClick={() => commitFontScale(DEFAULT_FONT_SCALE)}
              className="inline-flex h-9 items-center justify-center rounded-md border border-input px-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              disabled={fontScale === DEFAULT_FONT_SCALE}
            >
              Reset
            </button>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            Scales the app&apos;s typography. The slider moves in 5% steps; the number field accepts
            any value from 25% to 400%.
          </p>
        </div>
      </div>

      <Separator />

      <PushDeviceManagement contacts={contacts} channels={channels} />
    </div>
  );
}
