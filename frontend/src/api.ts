import { noteResponse } from './stores/offlineStore';
import type { DmRetries } from './stores/dmDeliveryStore';
import type {
  ChangelogEntry,
  CoverageResponse,
  PacketReach,
  AppSettings,
  AppSettingsUpdate,
  BulkCreateHashtagChannelsResult,
  Channel,
  ChannelDetail,
  ChannelUnreadSummary,
  CommandResponse,
  Contact,
  ContactAnalytics,
  ContactAdvertPathSummary,
  ContactTelemetryResponse,
  FanoutConfig,
  HealthStatus,
  MaintenanceResult,
  AreaAlertStatus,
  AreaCounty,
  HeardChannels,
  LinkPreview,
  MeshReport,
  LongestRangeResponse,
  MostHopsResponse,
  Message,
  MessageReaction,
  MessagesAroundResponse,
  RawPacket,
  RawPacketHistoryPage,
  RadioAdvertMode,
  RadioConfig,
  RadioConfigUpdate,
  RadioDiscoveryResponse,
  RadioRegionDiscoveryResponse,
  RadioTraceHopRequest,
  RadioTraceResponse,
  RadioDiscoveryTarget,
  PathDiscoveryResponse,
  PushSubscriptionInfo,
  ResendChannelMessageResponse,
  RepeaterAclResponse,
  RepeaterAdvertIntervalsResponse,
  RepeaterLoginResponse,
  RepeaterLppTelemetryResponse,
  RepeaterNeighborsResponse,
  RepeaterNodeInfoResponse,
  RepeaterOwnerInfoResponse,
  RepeaterRadioSettingsResponse,
  RepeaterRegionsResponse,
  RepeaterHealthResponse,
  RelayHistoryDay,
  HeardDirectResponse,
  ChannelActivityResponse,
  RepeaterStatusResponse,
  RoomKeepAliveResponse,
  BatteryForecast,
  TelemetryHistoryEntry,
  TelemetrySchedule,
  TrackedTelemetryContactsResponse,
  TrackedTelemetryResponse,
  StatisticsResponse,
  TraceResponse,
  UnreadCounts,
} from './types';

const API_BASE = './api';

/** Error thrown by API calls, carrying the HTTP status so callers can tell
 * retryable failures from ones the mesh already answered (e.g. 422 timeouts). */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const AUTH_RELOAD_KEY = 'meshshack-auth-reload-at';
/** Reload for re-authentication at most this often, so a login that keeps
 * failing does not turn into a reload loop. */
const AUTH_RELOAD_MIN_MS = 30_000;

/**
 * The session in front of the API ended: HTTP Basic auth was cleared, or a
 * login proxy (Authelia, Authentik, oauth2-proxy...) expired and answers 401
 * or redirects API calls to its login page. Reload so the browser, or the
 * proxy, can ask the user to sign in again. An installed app (PWA) otherwise
 * stays broken until it is force-quit.
 */
export function reloadForReauth(
  storage: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage,
  reload: () => void = () => window.location.reload(),
  now: number = Date.now()
): boolean {
  try {
    const last = Number(storage.getItem(AUTH_RELOAD_KEY) ?? 0);
    if (now - last < AUTH_RELOAD_MIN_MS) return false;
    storage.setItem(AUTH_RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}

/** A response that is the auth layer's, not the API's. */
export function isAuthExpiredResponse(
  res: Pick<Response, 'status' | 'redirected' | 'headers'>
): boolean {
  if (res.status === 401) return true;
  // A login proxy that redirects to its sign-in page answers JSON calls with HTML.
  return res.redirected && (res.headers?.get('content-type') ?? '').includes('text/html');
}

const MAX_ERROR_TEXT = 300;

/**
 * A short message for a failed API response. FastAPI sends {"detail": ...}.
 * Anything else, such as a reverse proxy's HTML error page while MeshShack
 * restarts, is summarized instead of shown raw.
 */
export function describeErrorResponse(
  res: Pick<Response, 'status' | 'statusText' | 'headers'>,
  body: string
): string {
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed.detail === 'string' && parsed.detail) return parsed.detail;
    if (parsed && parsed.detail !== undefined) return JSON.stringify(parsed.detail);
  } catch {
    // Not JSON
  }
  const status = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
  const isHtml =
    (res.headers?.get('content-type') ?? '').includes('text/html') ||
    /^\s*<(!doctype|html)/i.test(body);
  if (isHtml || !body.trim()) {
    return [502, 503, 504].includes(res.status)
      ? `MeshShack could not be reached (${status}). It may be restarting; try again in a moment.`
      : status;
  }
  const text = body.trim();
  return text.length > MAX_ERROR_TEXT ? `${text.slice(0, MAX_ERROR_TEXT)}…` : text;
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const hasBody = options?.body !== undefined;
  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      ...(hasBody && { 'Content-Type': 'application/json' }),
      ...options?.headers,
    },
  });
  noteResponse(res);
  if (isAuthExpiredResponse(res)) {
    reloadForReauth();
    throw new ApiError('Signed out: reloading to sign in again', 401);
  }
  if (!res.ok) {
    const errorText = await res.text();
    throw new ApiError(describeErrorResponse(res, errorText), res.status);
  }
  return res.json();
}

/** Check if an error is an AbortError (request was cancelled) */
export function isAbortError(err: unknown): boolean {
  // DOMException is thrown by fetch when aborted, and it's not an Error subclass
  if (err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  // Also check for Error with AbortError name (for compatibility)
  return err instanceof Error && err.name === 'AbortError';
}

interface DecryptResult {
  started: boolean;
  total_packets: number;
  message: string;
}

export interface BackupEntry {
  name: string;
  size: number;
  created_at: number;
}

export interface ScheduledMessage {
  id: number;
  conversation_type: 'channel' | 'contact';
  conversation_key: string;
  text: string;
  next_at: number;
  repeat: 'once' | 'daily' | 'weekly';
  created_at: number;
  last_sent_at: number | null;
  last_error: string | null;
  /** Waits until the contact is heard; next_at is then when it gives up. */
  when_heard: boolean;
}

/** Where a conversation's unread messages now start. */
interface MarkedUnread {
  state_key: string;
  last_read_at: number;
  unread_from_id: number;
  unread_count: number;
}

export const api = {
  getLinkPreview: (url: string) =>
    fetchJson<LinkPreview>(`/link-preview?url=${encodeURIComponent(url)}`),
  /** Name and size of a qu.ax file that is not a picture. */
  getAttachmentInfo: (fileId: string) =>
    fetchJson<{ name: string; size: string }>(`/attachments/qu.ax/${fileId}/info`),
  /** Upload a file to the chosen file host; anyone with the returned link can open it. */
  uploadAttachment: (file: File) =>
    fetchJson<{ url: string; size: number }>(
      `/attachments?filename=${encodeURIComponent(file.name || 'file')}`,
      {
        method: 'POST',
        body: file,
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
      }
    ),
  getScheduledMessages: () => fetchJson<ScheduledMessage[]>('/scheduled-messages'),
  createScheduledMessage: (body: {
    conversation_type: 'channel' | 'contact';
    conversation_key: string;
    text: string;
    send_at?: number;
    when_heard?: boolean;
    timezone?: string;
    repeat: ScheduledMessage['repeat'];
  }) =>
    fetchJson<ScheduledMessage>('/scheduled-messages', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteScheduledMessage: (id: number) =>
    fetchJson<{ status: string }>(`/scheduled-messages/${id}`, { method: 'DELETE' }),
  getBackups: () => fetchJson<BackupEntry[]>('/backups'),
  createBackup: () => fetchJson<BackupEntry>('/backups', { method: 'POST' }),
  // Health
  getHealth: () => fetchJson<HealthStatus>('/health'),

  // Radio config
  getRadioConfig: () => fetchJson<RadioConfig>('/radio/config'),
  updateRadioConfig: (config: RadioConfigUpdate) =>
    fetchJson<RadioConfig>('/radio/config', {
      method: 'PATCH',
      body: JSON.stringify(config),
    }),
  getPrivateKey: () => fetchJson<{ private_key: string }>('/radio/private-key'),
  setPrivateKey: (privateKey: string) =>
    fetchJson<{ status: string }>('/radio/private-key', {
      method: 'PUT',
      body: JSON.stringify({ private_key: privateKey }),
    }),
  sendAdvertisement: (mode: RadioAdvertMode = 'flood') =>
    fetchJson<{ status: string }>('/radio/advertise', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  discoverMesh: (target: RadioDiscoveryTarget) =>
    fetchJson<RadioDiscoveryResponse>('/radio/discover', {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),
  discoverRegions: (publicKeys?: string[]) =>
    fetchJson<RadioRegionDiscoveryResponse>('/radio/discover-regions', {
      method: 'POST',
      body: JSON.stringify(publicKeys && publicKeys.length > 0 ? { public_keys: publicKeys } : {}),
    }),
  requestRadioTrace: (hopHashBytes: 1 | 2 | 4, hops: RadioTraceHopRequest[]) =>
    fetchJson<RadioTraceResponse>('/radio/trace', {
      method: 'POST',
      body: JSON.stringify({ hop_hash_bytes: hopHashBytes, hops }),
    }),
  sendRadioCommand: (command: string) =>
    fetchJson<CommandResponse>('/radio/command', {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  rebootRadio: () =>
    fetchJson<{ status: string; message: string }>('/radio/reboot', {
      method: 'POST',
    }),
  disconnectRadio: () =>
    fetchJson<{ status: string; message: string; connected: boolean; paused: boolean }>(
      '/radio/disconnect',
      {
        method: 'POST',
      }
    ),
  reconnectRadio: () =>
    fetchJson<{ status: string; message: string; connected: boolean }>('/radio/reconnect', {
      method: 'POST',
    }),

  // Contacts
  getContacts: (limit = 100, offset = 0) =>
    fetchJson<Contact[]>(`/contacts?limit=${limit}&offset=${offset}`),
  getRepeaterAdvertPaths: (limitPerRepeater = 10) =>
    fetchJson<ContactAdvertPathSummary[]>(
      `/contacts/repeaters/advert-paths?limit_per_repeater=${limitPerRepeater}`
    ),
  getContactAnalytics: (params: { publicKey?: string; name?: string }, signal?: AbortSignal) => {
    const searchParams = new URLSearchParams();
    if (params.publicKey) searchParams.set('public_key', params.publicKey);
    if (params.name) searchParams.set('name', params.name);
    return fetchJson<ContactAnalytics>(`/contacts/analytics?${searchParams.toString()}`, {
      signal,
    });
  },
  deleteContact: (publicKey: string) =>
    fetchJson<{ status: string }>(`/contacts/${publicKey}`, {
      method: 'DELETE',
    }),
  bulkDeleteContacts: (publicKeys: string[]) =>
    fetchJson<{ deleted: number }>('/contacts/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ public_keys: publicKeys }),
    }),
  createContact: (publicKey: string, name?: string, tryHistorical?: boolean, type?: number) =>
    fetchJson<Contact>('/contacts', {
      method: 'POST',
      body: JSON.stringify({ public_key: publicKey, name, type, try_historical: tryHistorical }),
    }),
  markContactRead: (publicKey: string) =>
    fetchJson<{ status: string; public_key: string }>(`/contacts/${publicKey}/mark-read`, {
      method: 'POST',
    }),
  markContactUnread: (publicKey: string) =>
    fetchJson<MarkedUnread>(`/contacts/${publicKey}/mark-unread`, { method: 'POST' }),
  sendRepeaterCommand: (publicKey: string, command: string) =>
    fetchJson<CommandResponse>(`/contacts/${publicKey}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  requestTrace: (publicKey: string) =>
    fetchJson<TraceResponse>(`/contacts/${publicKey}/trace`, {
      method: 'POST',
    }),
  requestPathDiscovery: (publicKey: string) =>
    fetchJson<PathDiscoveryResponse>(`/contacts/${publicKey}/path-discovery`, {
      method: 'POST',
    }),
  setContactRoutingOverride: (publicKey: string, route: string) =>
    fetchJson<{ status: string; public_key: string }>(`/contacts/${publicKey}/routing-override`, {
      method: 'POST',
      body: JSON.stringify({ route }),
    }),

  // Channels
  getChannels: () => fetchJson<Channel[]>('/channels'),
  createChannel: (name: string, key?: string) =>
    fetchJson<Channel>('/channels', {
      method: 'POST',
      body: JSON.stringify({ name, key }),
    }),
  bulkCreateHashtagChannels: (channelNames: string[], tryHistorical?: boolean) =>
    fetchJson<BulkCreateHashtagChannelsResult>('/channels/bulk-hashtag', {
      method: 'POST',
      body: JSON.stringify({ channel_names: channelNames, try_historical: tryHistorical }),
    }),
  getDmRetries: () => fetchJson<DmRetries>('/messages/dm-retries'),
  getSavedMessages: (limit: number, offset: number, signal?: AbortSignal) =>
    fetchJson<Message[]>(`/messages/saved?limit=${limit}&offset=${offset}`, { signal }),
  getSavedMessageIds: () => fetchJson<number[]>('/messages/saved/ids'),
  setMessageSaved: (messageId: number, saved: boolean) =>
    fetchJson<{ saved: boolean }>(`/messages/${messageId}/saved`, {
      method: saved ? 'PUT' : 'DELETE',
    }),
  /** Reactions to a message, oldest first; `target` is its MeshCore Open hash. */
  getMessageReactions: (messageId: number, target: string) =>
    fetchJson<MessageReaction[]>(`/messages/${messageId}/reactions?target=${target}`),
  markUnreadFrom: (messageId: number) =>
    fetchJson<MarkedUnread>(`/messages/${messageId}/mark-unread`, { method: 'POST' }),
  deleteMessage: (messageId: number) =>
    fetchJson<{ status: string; message_id: number }>(`/messages/${messageId}`, {
      method: 'DELETE',
    }),
  deleteChannel: (key: string) =>
    fetchJson<{ status: string }>(`/channels/${key}`, { method: 'DELETE' }),
  getPacketReach: (packetId: number) =>
    fetchJson<PacketReach>(`/packets/${packetId}/reach`, { method: 'POST' }),
  // POST runs the live radio probe; GET /api/debug returns only stored state.
  getDebugSnapshot: () => fetchJson<unknown>('/debug', { method: 'POST' }),
  getChannelDetail: (key: string) => fetchJson<ChannelDetail>(`/channels/${key}/detail`),
  markChannelRead: (key: string) =>
    fetchJson<{ status: string; key: string }>(`/channels/${key}/mark-read`, {
      method: 'POST',
    }),
  markChannelUnread: (key: string) =>
    fetchJson<MarkedUnread>(`/channels/${key}/mark-unread`, { method: 'POST' }),
  summarizeChannelUnread: (key: string, after: number) =>
    fetchJson<ChannelUnreadSummary>(`/channels/${key}/summarize-unread?after=${after}`, {
      method: 'POST',
    }),
  setChannelFloodScopeOverride: (key: string, floodScopeOverride: string) =>
    fetchJson<Channel>(`/channels/${key}/flood-scope-override`, {
      method: 'POST',
      body: JSON.stringify({ flood_scope_override: floodScopeOverride }),
    }),

  setContactFloodScopeOverride: (publicKey: string, floodScopeOverride: string) =>
    fetchJson<Contact>(`/contacts/${publicKey}/flood-scope-override`, {
      method: 'POST',
      body: JSON.stringify({ flood_scope_override: floodScopeOverride }),
    }),

  setChannelPathHashModeOverride: (key: string, pathHashModeOverride: number | null) =>
    fetchJson<Channel>(`/channels/${key}/path-hash-mode-override`, {
      method: 'POST',
      body: JSON.stringify({ path_hash_mode_override: pathHashModeOverride }),
    }),

  // Messages
  getMessages: (
    params?: {
      limit?: number;
      offset?: number;
      type?: 'PRIV' | 'CHAN';
      conversation_key?: string;
      before?: number;
      before_id?: number;
      after?: number;
      after_id?: number;
      q?: string;
      mentions?: boolean;
    },
    signal?: AbortSignal
  ) => {
    const searchParams = new URLSearchParams();
    if (params?.limit !== undefined) searchParams.set('limit', params.limit.toString());
    if (params?.offset !== undefined) searchParams.set('offset', params.offset.toString());
    if (params?.type) searchParams.set('type', params.type);
    if (params?.conversation_key) searchParams.set('conversation_key', params.conversation_key);
    if (params?.before !== undefined) searchParams.set('before', params.before.toString());
    if (params?.before_id !== undefined) searchParams.set('before_id', params.before_id.toString());
    if (params?.after !== undefined) searchParams.set('after', params.after.toString());
    if (params?.after_id !== undefined) searchParams.set('after_id', params.after_id.toString());
    if (params?.q) searchParams.set('q', params.q);
    if (params?.mentions) searchParams.set('mentions', 'true');
    const query = searchParams.toString();
    return fetchJson<Message[]>(`/messages${query ? `?${query}` : ''}`, { signal });
  },
  getMessagesAround: (
    messageId: number,
    type?: 'PRIV' | 'CHAN',
    conversationKey?: string,
    signal?: AbortSignal
  ) => {
    const searchParams = new URLSearchParams();
    if (type) searchParams.set('type', type);
    if (conversationKey) searchParams.set('conversation_key', conversationKey);
    const query = searchParams.toString();
    return fetchJson<MessagesAroundResponse>(
      `/messages/around/${messageId}${query ? `?${query}` : ''}`,
      { signal }
    );
  },
  sendDirectMessage: (destination: string, text: string) =>
    fetchJson<Message>('/messages/direct', {
      method: 'POST',
      body: JSON.stringify({ destination, text }),
    }),
  sendChannelMessage: (channelKey: string, text: string) =>
    fetchJson<Message>('/messages/channel', {
      method: 'POST',
      body: JSON.stringify({ channel_key: channelKey, text }),
    }),
  resendChannelMessage: (messageId: number, newTimestamp?: boolean) =>
    fetchJson<ResendChannelMessageResponse>(
      `/messages/channel/${messageId}/resend${newTimestamp ? '?new_timestamp=true' : ''}`,
      { method: 'POST' }
    ),

  // Packets
  getPacket: (packetId: number) => fetchJson<RawPacket>(`/packets/${packetId}`),
  /** One page of stored packets, newest first. `before` is the last packet of the previous page. */
  getPacketHistory: (
    params: { since: number; until: number; before?: Pick<RawPacket, 'id' | 'timestamp'> },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams({ since: `${params.since}`, until: `${params.until}` });
    if (params.before) {
      query.set('before_timestamp', `${params.before.timestamp}`);
      query.set('before_id', `${params.before.id}`);
    }
    return fetchJson<RawPacketHistoryPage>(`/packets?${query}`, { signal });
  },
  getUndecryptedPacketCount: () => fetchJson<{ count: number }>('/packets/undecrypted/count'),
  decryptHistoricalPackets: (params: {
    key_type: 'channel' | 'contact';
    channel_key?: string;
    channel_name?: string;
  }) =>
    fetchJson<DecryptResult>('/packets/decrypt/historical', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  runMaintenance: (options: { pruneUndecryptedDays?: number; purgeLinkedRawPackets?: boolean }) =>
    fetchJson<MaintenanceResult>('/packets/maintenance', {
      method: 'POST',
      body: JSON.stringify({
        ...(options.pruneUndecryptedDays !== undefined && {
          prune_undecrypted_days: options.pruneUndecryptedDays,
        }),
        ...(options.purgeLinkedRawPackets !== undefined && {
          purge_linked_raw_packets: options.purgeLinkedRawPackets,
        }),
      }),
    }),

  // Read State
  getUnreads: () => fetchJson<UnreadCounts>('/read-state/unreads'),
  markAllRead: () =>
    fetchJson<{ status: string; timestamp: number }>('/read-state/mark-all-read', {
      method: 'POST',
    }),

  // App Settings
  getSettings: () => fetchJson<AppSettings>('/settings'),
  updateSettings: (settings: AppSettingsUpdate) =>
    fetchJson<AppSettings>('/settings', {
      method: 'PATCH',
      body: JSON.stringify(settings),
    }),

  // Block lists
  toggleBlockedKey: (key: string) =>
    fetchJson<AppSettings>('/settings/blocked-keys/toggle', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  toggleBlockedName: (name: string) =>
    fetchJson<AppSettings>('/settings/blocked-names/toggle', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  // Tracked telemetry
  toggleTrackedTelemetry: (publicKey: string) =>
    fetchJson<TrackedTelemetryResponse>('/settings/tracked-telemetry/toggle', {
      method: 'POST',
      body: JSON.stringify({ public_key: publicKey }),
    }),

  getTelemetrySchedule: () => fetchJson<TelemetrySchedule>('/settings/tracked-telemetry/schedule'),

  getTrackedTelemetryLatest: () =>
    fetchJson<Record<string, TelemetryHistoryEntry>>('/settings/tracked-telemetry/latest'),

  // Tracked contact telemetry
  toggleTrackedTelemetryContact: (publicKey: string) =>
    fetchJson<TrackedTelemetryContactsResponse>('/settings/tracked-telemetry-contacts/toggle', {
      method: 'POST',
      body: JSON.stringify({ public_key: publicKey }),
    }),

  getContactTelemetrySchedule: () =>
    fetchJson<TelemetrySchedule>('/settings/tracked-telemetry-contacts/schedule'),

  // Favorites
  toggleFavorite: (type: 'channel' | 'contact', id: string) =>
    fetchJson<{ type: string; id: string; favorite: boolean }>('/settings/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify({ type, id }),
    }),

  toggleChannelMute: (key: string) =>
    fetchJson<{ key: string; muted: boolean }>('/settings/muted-channels/toggle', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),

  // Fanout
  getFanoutConfigs: () => fetchJson<FanoutConfig[]>('/fanout'),
  createFanoutConfig: (config: {
    type: string;
    name: string;
    config: Record<string, unknown>;
    scope: Record<string, unknown>;
    enabled?: boolean;
  }) =>
    fetchJson<FanoutConfig>('/fanout', {
      method: 'POST',
      body: JSON.stringify(config),
    }),
  updateFanoutConfig: (
    id: string,
    update: {
      name?: string;
      config?: Record<string, unknown>;
      scope?: Record<string, unknown>;
      enabled?: boolean;
    }
  ) =>
    fetchJson<FanoutConfig>(`/fanout/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(update),
    }),
  deleteFanoutConfig: (id: string) =>
    fetchJson<{ deleted: boolean }>(`/fanout/${id}`, {
      method: 'DELETE',
    }),
  disableBotsUntilRestart: () =>
    fetchJson<{
      status: string;
      bots_disabled: boolean;
      bots_disabled_source: 'env' | 'until_restart';
    }>('/fanout/bots/disable-until-restart', {
      method: 'POST',
    }),

  // Statistics
  getStatistics: () => fetchJson<StatisticsResponse>('/statistics'),
  getCoverage: (days = 7) => fetchJson<CoverageResponse>(`/statistics/coverage?days=${days}`),
  getChangelog: () => fetchJson<{ entries: ChangelogEntry[] }>('/changelog'),
  getRepeaterHealth: () => fetchJson<RepeaterHealthResponse>('/statistics/repeater-health'),
  getRepeaterRelayHistory: (prefix: string, publicKey: string | null, days = 14) => {
    const params = new URLSearchParams({ prefix, days: String(days) });
    if (publicKey) params.set('public_key', publicKey);
    return fetchJson<{ days: RelayHistoryDay[] }>(`/statistics/repeater-health/history?${params}`);
  },
  getAreaAlerts: () => fetchJson<AreaAlertStatus>('/area-alerts'),
  getAreaCounties: (state: string) =>
    fetchJson<AreaCounty[]>(`/area-alerts/counties?state=${state}`),
  sendAreaAlertTest: (target: 'me' | 'channel') =>
    fetchJson<{ status: string }>(`/area-alerts/test?target=${target}`, { method: 'POST' }),
  getChannelsHeard: () => fetchJson<HeardChannels>('/statistics/channels-heard'),
  tryChannelName: (name: string) =>
    fetchJson<{ name: string; packets: number }>(
      `/statistics/channels-heard/try?name=${encodeURIComponent(name)}`,
      { method: 'POST' }
    ),
  getMeshReport: (days: number) => fetchJson<MeshReport>(`/statistics/report?days=${days}`),
  sendMeshReport: (days: number) =>
    fetchJson<{ status: string }>(`/statistics/report/send?days=${days}`, { method: 'POST' }),
  getLongestRange: (days: number) =>
    fetchJson<LongestRangeResponse>(`/statistics/longest-range?days=${days}`),
  getMostHops: (days: number) => fetchJson<MostHopsResponse>(`/statistics/most-hops?days=${days}`),
  getHeardDirect: (days = 7) =>
    fetchJson<HeardDirectResponse>(`/statistics/heard-direct?days=${days}`),
  getChannelActivity: (channelKey: string, days = 30) =>
    fetchJson<ChannelActivityResponse>(
      `/statistics/channel/${encodeURIComponent(channelKey)}?days=${days}&tz_offset_minutes=${-new Date().getTimezoneOffset()}`
    ),

  // Granular repeater endpoints
  repeaterLogin: (publicKey: string, password: string) =>
    fetchJson<RepeaterLoginResponse>(`/contacts/${publicKey}/repeater/login`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  repeaterStatus: (publicKey: string) =>
    fetchJson<RepeaterStatusResponse>(`/contacts/${publicKey}/repeater/status`, {
      method: 'POST',
    }),
  repeaterNeighbors: (publicKey: string) =>
    fetchJson<RepeaterNeighborsResponse>(`/contacts/${publicKey}/repeater/neighbors`, {
      method: 'POST',
    }),
  repeaterNodeInfo: (publicKey: string) =>
    fetchJson<RepeaterNodeInfoResponse>(`/contacts/${publicKey}/repeater/node-info`, {
      method: 'POST',
    }),
  repeaterAcl: (publicKey: string) =>
    fetchJson<RepeaterAclResponse>(`/contacts/${publicKey}/repeater/acl`, {
      method: 'POST',
    }),
  repeaterRadioSettings: (publicKey: string) =>
    fetchJson<RepeaterRadioSettingsResponse>(`/contacts/${publicKey}/repeater/radio-settings`, {
      method: 'POST',
    }),
  repeaterAdvertIntervals: (publicKey: string) =>
    fetchJson<RepeaterAdvertIntervalsResponse>(`/contacts/${publicKey}/repeater/advert-intervals`, {
      method: 'POST',
    }),
  repeaterOwnerInfo: (publicKey: string) =>
    fetchJson<RepeaterOwnerInfoResponse>(`/contacts/${publicKey}/repeater/owner-info`, {
      method: 'POST',
    }),
  repeaterRegions: (publicKey: string) =>
    fetchJson<RepeaterRegionsResponse>(`/contacts/${publicKey}/repeater/regions`, {
      method: 'POST',
    }),
  repeaterLppTelemetry: (publicKey: string) =>
    fetchJson<RepeaterLppTelemetryResponse>(`/contacts/${publicKey}/repeater/lpp-telemetry`, {
      method: 'POST',
    }),
  repeaterBatteryForecast: (publicKey: string) =>
    fetchJson<BatteryForecast>(`/contacts/${publicKey}/repeater/battery-forecast`),
  repeaterTelemetryHistory: (publicKey: string) =>
    fetchJson<TelemetryHistoryEntry[]>(`/contacts/${publicKey}/repeater/telemetry-history`),
  // Contact telemetry (universal, any contact type)
  requestContactTelemetry: (publicKey: string) =>
    fetchJson<ContactTelemetryResponse>(`/contacts/${publicKey}/telemetry`, {
      method: 'POST',
    }),
  contactTelemetryHistory: (publicKey: string) =>
    fetchJson<TelemetryHistoryEntry[]>(`/contacts/${publicKey}/telemetry-history`),
  roomLogin: (publicKey: string, password: string) =>
    fetchJson<RepeaterLoginResponse>(`/contacts/${publicKey}/room/login`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  roomKeepAlive: (publicKey: string) =>
    fetchJson<RoomKeepAliveResponse>(`/contacts/${publicKey}/room/keepalive`, {
      method: 'POST',
    }),
  roomStatus: (publicKey: string) =>
    fetchJson<RepeaterStatusResponse>(`/contacts/${publicKey}/room/status`, {
      method: 'POST',
    }),
  roomAcl: (publicKey: string) =>
    fetchJson<RepeaterAclResponse>(`/contacts/${publicKey}/room/acl`, {
      method: 'POST',
    }),
  roomLppTelemetry: (publicKey: string) =>
    fetchJson<RepeaterLppTelemetryResponse>(`/contacts/${publicKey}/room/lpp-telemetry`, {
      method: 'POST',
    }),

  // Push Notifications
  getVapidPublicKey: () => fetchJson<{ public_key: string }>('/push/vapid-public-key'),
  pushSubscribe: (subscription: {
    endpoint: string;
    p256dh: string;
    auth: string;
    label?: string;
  }) =>
    fetchJson<PushSubscriptionInfo>('/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(subscription),
    }),
  getPushSubscriptions: () => fetchJson<PushSubscriptionInfo[]>('/push/subscriptions'),
  deletePushSubscription: (id: string) =>
    fetchJson<{ deleted: boolean }>(`/push/subscriptions/${id}`, { method: 'DELETE' }),
  testPushSubscription: (id: string) =>
    fetchJson<{ status: string }>(`/push/subscriptions/${id}/test`, { method: 'POST' }),
  getPushConversations: () => fetchJson<string[]>('/push/conversations'),
  togglePushConversation: (key: string) =>
    fetchJson<string[]>('/push/conversations/toggle', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
};
