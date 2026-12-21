/**
 * Display preferences live on the server, so every browser and device shares
 * them. Each browser keeps a copy in localStorage, which the app reads as
 * before: it is refreshed from the server when the app loads, and every change
 * is written there and sent to the server.
 *
 * Drafts, the conversation last open and remembered passwords stay in the
 * browser: they belong to one device (or are secrets), not to the settings.
 */

const API = './api/preferences';
const FLUSH_DELAY_MS = 300;
const RETRY_DELAY_MS = 10_000;

/** The preferences kept on the server. */
const SYNCED_KEYS = [
  'meshcore_browser_notifications_enabled_by_conversation',
  'meshcore_security_warning_acknowledged',
  'remoteterm-add-channel-exact-name',
  'remoteterm-add-channel-try-stored',
  'remoteterm-auto-focus-input',
  'remoteterm-bulk-delete-sort',
  'remoteterm-channels-heard-older',
  'remoteterm-contact-telemetry-metric',
  'remoteterm-cracker-decrypt-stored',
  'remoteterm-cracker-max-length',
  'remoteterm-cracker-retry-longer',
  'remoteterm-cracker-turbo',
  'remoteterm-cracker-word-pairs',
  'remoteterm-distance-unit',
  'remoteterm-font-scale',
  'remoteterm-last-seen-version',
  'remoteterm-link-previews',
  'remoteterm-local-label',
  'remoteterm-map-color-by',
  'remoteterm-map-layer',
  'remoteterm-map-packets',
  'remoteterm-map-since',
  'remoteterm-mesh-report-days',
  'remoteterm-packet-feed-autoscroll',
  'remoteterm-packet-feed-hidden-types',
  'remoteterm-packet-feed-stats-hidden',
  'remoteterm-packet-feed-stats-window',
  'remoteterm-recent-emoji',
  'remoteterm-recent-trace-nodes',
  'remoteterm-recent-traces',
  'remoteterm-render-rich-payloads',
  'remoteterm-reopen-last-conversation',
  'remoteterm-repeater-neighbors-sort',
  'remoteterm-repeater-telemetry-metric',
  'remoteterm-show-battery-percent',
  'remoteterm-show-battery-voltage',
  'remoteterm-show-path-hop-width',
  'remoteterm-sidebar-collapse-state',
  'remoteterm-sidebar-repeater-power',
  'remoteterm-sidebar-repeater-temperature',
  'remoteterm-sidebar-section-sort-orders',
  'remoteterm-sortOrder',
  'remoteterm-status-dot-pulse',
  'remoteterm-text-replace-enabled',
  'remoteterm-text-replace-map',
  'remoteterm-theme',
  'remoteterm-trace-sort',
  'remoteterm-visualizer-settings',
] as const;

export type SyncedPreferenceKey = (typeof SYNCED_KEYS)[number];

export const SYNCED_PREFERENCE_KEYS: ReadonlySet<string> = new Set(SYNCED_KEYS);

let pending: Record<string, string | null> = {};
let sending: Record<string, string | null> = {};
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // localStorage may be unavailable (private mode, quota)
  }
}

function schedule(delay: number): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushPreferences();
  }, delay);
}

function queue(key: string, value: string | null): void {
  if (!SYNCED_PREFERENCE_KEYS.has(key)) return;
  pending[key] = value;
  schedule(FLUSH_DELAY_MS);
}

/** Send the queued changes now. A failed send is kept and retried. */
export async function flushPreferences(options: { keepalive?: boolean } = {}): Promise<void> {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const body = pending;
  if (Object.keys(body).length === 0) return;
  pending = {};
  sending = { ...sending, ...body };
  try {
    const res = await fetch(API, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: options.keepalive,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    console.debug('Could not save preferences to the server; will retry', err);
    // Keep anything changed again meanwhile; it is newer.
    pending = { ...body, ...pending };
    schedule(RETRY_DELAY_MS);
  } finally {
    for (const key of Object.keys(body)) {
      if (sending[key] === body[key]) delete sending[key];
    }
  }
}

/** localStorage.setItem, also saved to the server for a synced preference. */
export function storeSet(key: string, value: string): void {
  // Views save their state again after taking another browser's change; sending
  // it back could have two browsers trading old values.
  if (readLocal(key) === value) return;
  writeLocal(key, value);
  queue(key, value);
}

/** localStorage.removeItem, also cleared on the server for a synced preference. */
export function storeRemove(key: string): void {
  writeLocal(key, null);
  queue(key, null);
}

/**
 * Take changes made in another browser (pushed over the WebSocket). Returns the
 * keys whose value is new here. A key this browser is itself saving is skipped:
 * its value reaches the server last.
 */
export function applyRemotePreferences(changed: unknown): string[] {
  const applied: string[] = [];
  if (!changed || typeof changed !== 'object') return applied;
  for (const [key, value] of Object.entries(changed as Record<string, unknown>)) {
    if (!SYNCED_PREFERENCE_KEYS.has(key) || key in pending || key in sending) continue;
    if (value !== null && typeof value !== 'string') continue;
    if (readLocal(key) === value) continue;
    writeLocal(key, value);
    applied.push(key);
  }
  return applied;
}

/**
 * Before the app first draws: copy the server's preferences into this browser.
 * A preference the server has never seen is uploaded from here, so settings
 * made before this existed are kept. Gives up after `timeoutMs` and goes on
 * with what this browser has.
 */
export async function loadSyncedPreferences(timeoutMs = 3000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let server: Record<string, string | null>;
  try {
    const res = await fetch(API, { signal: controller.signal });
    if (!res.ok) return;
    server = (await res.json()) as Record<string, string | null>;
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }

  for (const key of SYNCED_PREFERENCE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(server, key)) {
      const value = server[key];
      if (value === null || typeof value === 'string') writeLocal(key, value);
      continue;
    }
    const local = readLocal(key);
    if (local !== null) queue(key, local);
  }
  await flushPreferences();
}

if (typeof window !== 'undefined') {
  // Closing the tab right after a change: still send it.
  window.addEventListener('pagehide', () => {
    void flushPreferences({ keepalive: true });
  });
}
