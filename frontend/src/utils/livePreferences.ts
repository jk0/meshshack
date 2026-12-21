import { useEffect, useRef } from 'react';

import { BATTERY_DISPLAY_CHANGE_EVENT } from './batteryDisplay';
import { applyFontScale, FONT_SCALE_KEY, getSavedFontScale } from './fontScale';
import { REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT } from './repeaterSidebarTelemetry';
import { STATUS_DOT_PULSE_CHANGE_EVENT } from './statusDotPulse';
import { applyRemotePreferences } from './syncedStorage';
import { applyTheme, getSavedTheme } from './theme';

/**
 * Settings changed in another browser show here at once. Views that keep a
 * setting in their own state re-read it with `usePreferenceSync`.
 */

const PREFERENCES_CHANGED_EVENT = 'remoteterm-preferences-changed';

/** Settings whose views already listen for an event of their own. */
const EVENTS: Record<string, string> = {
  'remoteterm-show-battery-percent': BATTERY_DISPLAY_CHANGE_EVENT,
  'remoteterm-show-battery-voltage': BATTERY_DISPLAY_CHANGE_EVENT,
  'remoteterm-sidebar-repeater-power': REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT,
  'remoteterm-sidebar-repeater-temperature': REPEATER_SIDEBAR_TELEMETRY_CHANGE_EVENT,
  'remoteterm-status-dot-pulse': STATUS_DOT_PULSE_CHANGE_EVENT,
};

/** Take and show settings changed in another browser (WebSocket `preferences`). */
export function applyLivePreferences(data: unknown): void {
  const changed = applyRemotePreferences(data);
  if (changed.length === 0) return;
  if (changed.includes('remoteterm-theme')) applyTheme(getSavedTheme());
  if (changed.includes(FONT_SCALE_KEY)) applyFontScale(getSavedFontScale());
  for (const name of new Set(changed.map((key) => EVENTS[key]).filter(Boolean))) {
    window.dispatchEvent(new Event(name));
  }
  window.dispatchEvent(new CustomEvent(PREFERENCES_CHANGED_EVENT, { detail: changed }));
}

/**
 * Run `reload` when another browser changed the setting(s) under `keys`; with
 * no keys, when it changed any.
 */
export function usePreferenceSync(reload: () => void, ...keys: string[]): void {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const watched = keys.join('\n');
  useEffect(() => {
    const wanted = watched ? watched.split('\n') : null;
    const onChange = (event: Event) => {
      const changed = (event as CustomEvent<string[]>).detail;
      if (!wanted || wanted.some((key) => changed.includes(key))) reloadRef.current();
    };
    window.addEventListener(PREFERENCES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(PREFERENCES_CHANGED_EVENT, onChange);
  }, [watched]);
}
