import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, Plus, Radio, RotateCw, Star, X } from 'lucide-react';

import { usePreferenceSync } from '../utils/livePreferences';
import type {
  Contact,
  RadioConfig,
  RadioTraceHopRequest,
  RadioTraceNode,
  RadioTraceResponse,
} from '../types';
import { CONTACT_TYPE_REPEATER } from '../types';
import { calculateDistance, formatDistance, isValidLocation } from '../utils/pathUtils';
import { useDistanceUnit } from '../contexts/DistanceUnitContext';
import { snrQuality } from '../utils/coverage';
import { getContactDisplayName } from '../utils/pubkey';
import { formatShortAgo } from '../utils/messageParser';
import { handleKeyboardActivate } from '../utils/a11y';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { cn } from '@/lib/utils';
import { useSavedSetting } from '../hooks/useSavedSetting';
import { storeSet } from '../utils/syncedStorage';

const TRACE_SORT_MODES = ['distance', 'recent', 'alpha'] as const;
type TraceSortMode = (typeof TRACE_SORT_MODES)[number];
type CustomHopBytes = 1 | 2 | 4;

const RECENT_TRACES_KEY = 'meshshack-recent-traces';
const MAX_RECENT_TRACES = 5;
const MAX_RENDERED_REPEATERS = 60;
const MAX_NEAREST = 10;

const isKeyList = (value: unknown) =>
  Array.isArray(value) && value.every((key) => typeof key === 'string');
const isKey = (value: unknown) => typeof value === 'string';

interface SavedTraceHop {
  kind: 'repeater' | 'custom';
  publicKey?: string;
  hopHex?: string;
  hopBytes?: CustomHopBytes;
  displayName: string;
}

interface SavedTrace {
  hops: SavedTraceHop[];
  ranAt: number;
  /** The lowest signal on the way, when the answer had one. */
  weakestSnr?: number | null;
}

function loadRecentTraces(): SavedTrace[] {
  try {
    const raw = localStorage.getItem(RECENT_TRACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT_TRACES) : [];
  } catch {
    return [];
  }
}

/** The same route is the same trace, whenever it ran. */
function traceId(trace: SavedTrace): string {
  return trace.hops.map((h) => h.publicKey ?? h.hopHex ?? '').join(',');
}

/** Out and back the same way reads as where it went; anything else as the whole route. */
function describeTrace(trace: SavedTrace): { title: string; detail: string } {
  const names = trace.hops.map((h) => h.displayName);
  const ids = traceId(trace).split(',');
  const middle = (names.length - 1) / 2;
  if (names.length % 2 === 1 && ids.every((id, i) => id === ids[ids.length - 1 - i])) {
    const through = names.slice(0, middle);
    return {
      title: names[middle],
      detail: through.length > 0 ? `through ${through.join(', ')}` : 'direct',
    };
  }
  return { title: names.join(' → '), detail: `${names.length} hops` };
}

function lowestSnr(result: RadioTraceResponse): number | null {
  const values = result.nodes.map((node) => node.snr).filter((snr) => typeof snr === 'number');
  return values.length > 0 ? Math.min(...values) : null;
}

function saveRecentTrace(trace: SavedTrace): void {
  try {
    const existing = loadRecentTraces();
    const deduped = existing.filter((t) => traceId(t) !== traceId(trace));
    const updated = [trace, ...deduped].slice(0, MAX_RECENT_TRACES);
    storeSet(RECENT_TRACES_KEY, JSON.stringify(updated));
  } catch {
    // localStorage may be disabled
  }
}

type TraceDraftHop =
  | { id: string; kind: 'repeater'; publicKey: string }
  | { id: string; kind: 'custom'; hopHex: string; hopBytes: CustomHopBytes };

function isSameRepeater(hop: TraceDraftHop | undefined, publicKey: string): boolean {
  if (!hop) return false;
  return hop.kind === 'repeater'
    ? hop.publicKey === publicKey
    : publicKey.toLowerCase().startsWith(hop.hopHex);
}

/** Which ends still need the repeater: a path that has it there already does not. */
function viaEnds(
  hops: TraceDraftHop[],
  viaKey: string | null
): { before: boolean; after: boolean } {
  if (!viaKey || hops.length === 0) return { before: false, after: false };
  return {
    before: !isSameRepeater(hops[0], viaKey),
    after: !isSameRepeater(hops[hops.length - 1], viaKey),
  };
}

interface TracePaneProps {
  contacts: Contact[];
  config: RadioConfig | null;
  onRunTracePath: (
    hopHashBytes: CustomHopBytes,
    hops: RadioTraceHopRequest[]
  ) => Promise<RadioTraceResponse>;
}

function matchesSearch(contact: Contact, query: string): boolean {
  return (
    (contact.name ?? '').toLowerCase().includes(query) ||
    contact.public_key.toLowerCase().startsWith(query)
  );
}

function getHeardTimestamp(contact: Contact): number {
  // last_advert is on the sender's clock, so it only stands in when nothing else is known.
  return contact.last_seen || contact.last_advert || 0;
}

function getDistanceKm(contact: Contact, config: RadioConfig | null): number | null {
  if (
    !config ||
    !isValidLocation(config.lat, config.lon) ||
    !isValidLocation(contact.lat, contact.lon)
  ) {
    return null;
  }
  return calculateDistance(config.lat, config.lon, contact.lat, contact.lon);
}

function getShortKey(publicKey: string | null | undefined): string {
  if (!publicKey) return 'unknown';
  return publicKey.slice(0, 12);
}

function ago(seconds: number): string {
  const text = formatShortAgo(seconds);
  if (text === 'now') return 'just now';
  // Older than a week it is a date.
  return /^\d+[mhd]$/.test(text) ? `${text} ago` : text;
}

function formatSNR(snr: number | null | undefined): string {
  if (typeof snr !== 'number' || Number.isNaN(snr)) {
    return '—';
  }
  return `${snr >= 0 ? '+' : ''}${snr.toFixed(1)} dB`;
}

function moveHop(hops: TraceDraftHop[], index: number, direction: -1 | 1): TraceDraftHop[] {
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= hops.length) {
    return hops;
  }
  const next = [...hops];
  const [item] = next.splice(index, 1);
  next.splice(nextIndex, 0, item);
  return next;
}

function normalizeCustomHopHex(value: string): string {
  return value.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
}

function nextDraftHopId(prefix: string, currentLength: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${currentLength}`;
}

const SIGNAL = {
  strong: { label: 'Strong', bars: 3, className: 'text-success' },
  fair: { label: 'Fair', bars: 2, className: 'text-warning' },
  weak: { label: 'Weak', bars: 1, className: 'text-destructive' },
} as const;

function SignalBars({ bars }: { bars: number }) {
  return (
    <span className="flex items-end gap-0.5" aria-hidden="true">
      {[1, 2, 3].map((bar) => (
        <span
          key={bar}
          className={cn('w-1 rounded-sm bg-current', bar > bars && 'opacity-25')}
          style={{ height: 3 + bar * 3 }}
        />
      ))}
    </span>
  );
}

/** The line between two nodes, with how well the lower one heard the upper one. */
function TraceLink({ snr, index }: { snr?: number | null; index: number }) {
  const signal = typeof snr === 'number' ? SIGNAL[snrQuality(snr)] : null;
  return (
    <div
      style={{ '--trace-step': index } as CSSProperties}
      className={cn(
        'trace-link -translate-x-px ml-3.5 border-l-2 pl-7',
        signal && 'trace-link-in',
        signal
          ? 'border-current py-1.5'
          : snr === null
            ? 'border-border py-1.5'
            : 'h-5 border-border',
        signal?.className
      )}
    >
      {signal ? (
        <span className="flex items-center gap-2 text-xs">
          <SignalBars bars={signal.bars} />
          <span className="font-mono text-sm">{formatSNR(snr)}</span>
          <span>{signal.label}</span>
        </span>
      ) : snr === null ? (
        <span className="text-xs text-muted-foreground">No signal reading</span>
      ) : null}
    </div>
  );
}

function TraceNodeRow({
  title,
  hint,
  subtitle,
  badge,
  fixed = false,
  actions,
  at = 0,
}: {
  title: string;
  /** Shown on hover: the key. */
  hint?: string;
  subtitle?: string;
  badge?: string;
  fixed?: boolean;
  actions?: ReactNode;
  /** How far down the route it is, 0 to 1: when the pulse passes. */
  at?: number;
}) {
  return (
    <div className="flex min-h-7 items-center gap-3">
      <div
        style={{ '--trace-at': at } as CSSProperties}
        className={cn(
          'trace-node flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium',
          fixed ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground'
        )}
        aria-hidden="true"
      >
        {badge ?? <Radio className="h-3.5 w-3.5" />}
      </div>
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className={cn('truncate text-sm', !fixed && 'font-medium')} title={hint}>
          {title}
        </span>
        {subtitle ? (
          <span className="shrink-0 text-xs text-muted-foreground">{subtitle}</span>
        ) : null}
      </div>
      {actions ? <div className="-my-1 flex shrink-0 items-center">{actions}</div> : null}
    </div>
  );
}

export function TracePane({ contacts, config, onRunTracePath }: TracePaneProps) {
  const { distanceUnit } = useDistanceUnit();
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useSavedSetting<TraceSortMode>(
    'meshshack-trace-sort',
    'distance',
    (value) => TRACE_SORT_MODES.includes(value as TraceSortMode)
  );
  const [draftHops, setDraftHops] = useState<TraceDraftHop[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RadioTraceResponse | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [customHopBytesDraft, setCustomHopBytesDraft] = useState<CustomHopBytes>(1);
  const [customHopHexDraft, setCustomHopHexDraft] = useState('');
  const [customHopError, setCustomHopError] = useState<string | null>(null);
  const [recentTraces, setRecentTraces] = useState<SavedTrace[]>(loadRecentTraces);
  const [browseAll, setBrowseAll] = useState(false);
  // A phone shows the list or the path, not both: back to the list to add a hop.
  const [addingHop, setAddingHop] = useState(false);
  usePreferenceSync(() => setRecentTraces(loadRecentTraces()), RECENT_TRACES_KEY);
  const [favoriteKeys, setFavoriteKeys] = useSavedSetting<string[]>(
    'meshshack-trace-favorites',
    [],
    isKeyList
  );
  const [savedViaKey, setSavedViaKey] = useSavedSetting<string>('meshshack-trace-via', '', isKey);
  // A recent trace that did not go through the repeater runs again as it was.
  const [viaSkipped, setViaSkipped] = useState(false);
  const activeRunTokenRef = useRef(0);

  const repeaters = useMemo(() => {
    const deduped = new Map<string, Contact>();
    for (const contact of contacts) {
      if (contact.type !== CONTACT_TYPE_REPEATER || contact.public_key.length !== 64) {
        continue;
      }
      if (!deduped.has(contact.public_key)) {
        deduped.set(contact.public_key, contact);
      }
    }
    return [...deduped.values()];
  }, [contacts]);

  const repeatersByKey = useMemo(
    () => new Map(repeaters.map((contact) => [contact.public_key, contact])),
    [repeaters]
  );

  const canSortByDistance = !!config && isValidLocation(config.lat, config.lon);

  // Without a location of our own there is no distance to go by.
  const sort: TraceSortMode = sortMode === 'distance' && !canSortByDistance ? 'recent' : sortMode;
  const query = searchQuery.trim().toLowerCase();

  const filteredRepeaters = useMemo(() => {
    const name = (contact: Contact) =>
      getContactDisplayName(contact.name, contact.public_key, contact.last_advert);
    const matching = repeaters.filter((contact) => matchesSearch(contact, query));
    if (sort === 'alpha') return matching.sort((a, b) => name(a).localeCompare(name(b)));
    // Nearest or latest first. Repeaters without a known distance come last.
    const rank = new Map(
      matching.map((contact) => [
        contact.public_key,
        sort === 'distance'
          ? (getDistanceKm(contact, config) ?? Number.MAX_VALUE)
          : -getHeardTimestamp(contact),
      ])
    );
    return matching.sort(
      (a, b) =>
        (rank.get(a.public_key) ?? 0) - (rank.get(b.public_key) ?? 0) ||
        name(a).localeCompare(name(b))
    );
  }, [config, query, repeaters, sort]);

  const favorites = useMemo(
    () =>
      favoriteKeys
        .map((key) => repeatersByKey.get(key))
        .filter((contact): contact is Contact => !!contact)
        .sort((left, right) =>
          getContactDisplayName(left.name, left.public_key, left.last_advert).localeCompare(
            getContactDisplayName(right.name, right.public_key, right.last_advert)
          )
        ),
    [favoriteKeys, repeatersByKey]
  );
  const showAll = browseAll || query !== '';
  // The page opens with the favorites and the nearest, not everything ever heard.
  const nearest = filteredRepeaters
    .filter((contact) => !favoriteKeys.includes(contact.public_key))
    .slice(0, MAX_NEAREST);
  const listedRepeaters = filteredRepeaters.slice(0, MAX_RENDERED_REPEATERS);

  const localRadioName = config?.name || 'Local radio';
  const localRadioKey = config?.public_key ?? null;
  const customHopBytesLocked = useMemo(
    () => draftHops.find((hop) => hop.kind === 'custom')?.hopBytes ?? null,
    [draftHops]
  );
  const effectiveHopHashBytes: CustomHopBytes = customHopBytesLocked ?? 4;

  const viaContact = viaSkipped ? null : (repeatersByKey.get(savedViaKey) ?? null);
  const viaKey = viaContact?.public_key ?? null;
  const viaName = viaContact
    ? getContactDisplayName(viaContact.name, viaContact.public_key, viaContact.last_advert)
    : '';
  const viaChoices = [...favorites, ...nearest];
  if (viaContact && !viaChoices.includes(viaContact)) viaChoices.unshift(viaContact);
  const via = viaEnds(draftHops, viaKey);
  const viaHop: TraceDraftHop[] = viaKey
    ? [{ id: 'via', kind: 'repeater', publicKey: viaKey }]
    : [];
  const pathHops = [...(via.before ? viaHop : []), ...draftHops, ...(via.after ? viaHop : [])];

  useEffect(() => {
    if (draftHops.length === 0) setViaSkipped(false);
  }, [draftHops.length]);

  useEffect(() => {
    if (!customDialogOpen) return;
    setCustomHopBytesDraft(customHopBytesLocked ?? 1);
    setCustomHopHexDraft('');
    setCustomHopError(null);
  }, [customDialogOpen, customHopBytesLocked]);

  const clearPendingResult = () => {
    activeRunTokenRef.current += 1;
    setLoading(false);
    if (result) setResult(null);
    if (error) setError(null);
  };

  const toggleFavorite = (publicKey: string) =>
    setFavoriteKeys(
      favoriteKeys.includes(publicKey)
        ? favoriteKeys.filter((key) => key !== publicKey)
        : [...favoriteKeys, publicKey]
    );

  const handleViaChange = (publicKey: string) => {
    setViaSkipped(false);
    setSavedViaKey(publicKey);
    clearPendingResult();
  };

  const handleAddRepeater = (publicKey: string) => {
    setAddingHop(false);
    setSearchQuery('');
    setDraftHops((current) => [
      ...current,
      {
        id: nextDraftHopId('repeater', current.length),
        kind: 'repeater',
        publicKey,
      },
    ]);
    clearPendingResult();
  };

  const handleAddCustomHop = () => {
    const hopBytes = customHopBytesLocked ?? customHopBytesDraft;
    const hopHex = normalizeCustomHopHex(customHopHexDraft);
    if (hopHex.length !== hopBytes * 2) {
      setCustomHopError(`Custom hop must be exactly ${hopBytes * 2} hex characters.`);
      return;
    }
    setDraftHops((current) => [
      ...current,
      {
        id: nextDraftHopId('custom', current.length),
        kind: 'custom',
        hopHex,
        hopBytes,
      },
    ]);
    clearPendingResult();
    setCustomDialogOpen(false);
    setAddingHop(false);
  };

  const handleRemoveHop = (id: string) => {
    setDraftHops((current) => current.filter((hop) => hop.id !== id));
    clearPendingResult();
  };

  const handleMoveHop = (index: number, direction: -1 | 1) => {
    setDraftHops((current) => moveHop(current, index, direction));
    clearPendingResult();
  };

  // Append the reversed hop chain (minus the current endpoint) to build a return
  // path, e.g. [R1, R2, R3] -> [R1, R2, R3, R2, R1]. A single hop is left as-is.
  // See issue #287. Reverses every queued hop, including custom prefixes.
  const handleReverseLink = () => {
    setDraftHops((current) => {
      if (current.length < 2) return current;
      const returnHops = [...current]
        .reverse()
        .slice(1)
        .map((hop, i): TraceDraftHop => ({
          ...hop,
          id: nextDraftHopId(hop.kind, current.length + i),
        }));
      return [...current, ...returnHops];
    });
    clearPendingResult();
  };

  const recordTraceRun = (hops: SavedTraceHop[], traceResult: RadioTraceResponse) => {
    saveRecentTrace({ hops, ranAt: Date.now(), weakestSnr: lowestSnr(traceResult) });
    setRecentTraces(loadRecentTraces());
  };

  const keepRecentTraces = (traces: SavedTrace[]) => {
    storeSet(RECENT_TRACES_KEY, JSON.stringify(traces));
    setRecentTraces(traces);
  };

  const handleLoadRecentTrace = async (trace: SavedTrace) => {
    const viaRepeaterKey = repeatersByKey.get(savedViaKey)?.public_key ?? null;
    const hops: TraceDraftHop[] = trace.hops.map((h, i) => {
      if (h.kind === 'repeater' && h.publicKey) {
        return {
          id: nextDraftHopId('repeater', i),
          kind: 'repeater' as const,
          publicKey: h.publicKey,
        };
      }
      return {
        id: nextDraftHopId('custom', i),
        kind: 'custom' as const,
        hopHex: h.hopHex ?? '',
        hopBytes: h.hopBytes ?? (1 as CustomHopBytes),
      };
    });
    const throughVia =
      !!viaRepeaterKey &&
      isSameRepeater(hops[0], viaRepeaterKey) &&
      isSameRepeater(hops[hops.length - 1], viaRepeaterKey);
    setViaSkipped(!throughVia);
    // Its ends show as the "through" rows again, so hops can be added in between.
    setDraftHops(throughVia && hops.length > 2 ? hops.slice(1, -1) : hops);

    // Determine hop hash bytes from the loaded hops
    const customHop = hops.find((h) => h.kind === 'custom');
    const hopHashBytes: CustomHopBytes = customHop?.hopBytes ?? 4;

    // Run the trace immediately
    const runToken = activeRunTokenRef.current + 1;
    activeRunTokenRef.current = runToken;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const traceResult = await onRunTracePath(
        hopHashBytes,
        hops.map((hop) =>
          hop.kind === 'repeater' ? { public_key: hop.publicKey } : { hop_hex: hop.hopHex }
        )
      );
      if (activeRunTokenRef.current !== runToken) return;
      setResult(traceResult);

      // Re-save to bump this trace to the top of recents
      recordTraceRun(trace.hops, traceResult);
    } catch (err) {
      if (activeRunTokenRef.current !== runToken) return;
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      if (activeRunTokenRef.current === runToken) setLoading(false);
    }
  };

  const handleRunTrace = async () => {
    if (draftHops.length === 0) {
      return;
    }
    const runToken = activeRunTokenRef.current + 1;
    activeRunTokenRef.current = runToken;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const traceResult = await onRunTracePath(
        effectiveHopHashBytes,
        pathHops.map((hop) =>
          hop.kind === 'repeater' ? { public_key: hop.publicKey } : { hop_hex: hop.hopHex }
        )
      );
      if (activeRunTokenRef.current !== runToken) {
        return;
      }
      setResult(traceResult);

      // Persist to recent traces
      const savedHops: SavedTraceHop[] = pathHops.map((hop) => {
        if (hop.kind === 'repeater') {
          const c = repeatersByKey.get(hop.publicKey);
          return {
            kind: 'repeater',
            publicKey: hop.publicKey,
            displayName: getContactDisplayName(c?.name, hop.publicKey, c?.last_advert ?? null),
          };
        }
        return {
          kind: 'custom',
          hopHex: hop.hopHex,
          hopBytes: hop.hopBytes,
          displayName: `${hop.hopHex.toUpperCase()} (${hop.hopBytes}B)`,
        };
      });
      recordTraceRun(savedHops, traceResult);
    } catch (err) {
      if (activeRunTokenRef.current !== runToken) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      if (activeRunTokenRef.current === runToken) {
        setLoading(false);
      }
    }
  };

  // The answer lists the same nodes as the path, in order, then the local radio.
  const resultNodes: (RadioTraceNode | undefined)[] =
    result && result.nodes.length === pathHops.length + 1 ? result.nodes : [];
  // undefined: not traced yet. null: the answer had no reading for it.
  const snrAt = (index: number) => {
    const node = resultNodes[index];
    return node ? (node.snr ?? null) : undefined;
  };
  const nodeNameAt = (index: number) => {
    const hop = pathHops[index];
    if (!hop) return localRadioName;
    if (hop.kind === 'custom') return hop.hopHex.toUpperCase();
    const contact = repeatersByKey.get(hop.publicKey);
    return getContactDisplayName(contact?.name, hop.publicKey, contact?.last_advert ?? null);
  };
  const weakest = resultNodes.reduce<{ index: number; snr: number } | null>((low, node, index) => {
    const snr = node?.snr;
    return typeof snr === 'number' && (!low || snr < low.snr) ? { index, snr } : low;
  }, null);

  const renderViaRow = (index: number) => (
    <>
      <TraceLink snr={snrAt(index)} index={index} />
      <TraceNodeRow
        title={viaName}
        hint={viaKey ?? undefined}
        subtitle="through"
        badge={String(index + 1)}
        at={(index + 1) / (pathHops.length + 1)}
      />
    </>
  );

  const renderRepeater = (contact: Contact) => {
    const displayName = getContactDisplayName(
      contact.name,
      contact.public_key,
      contact.last_advert
    );
    const distanceKm = getDistanceKm(contact, config);
    const selectedCount = draftHops.filter(
      (hop) => hop.kind === 'repeater' && hop.publicKey === contact.public_key
    ).length;
    const heardAt = getHeardTimestamp(contact);
    const details = [
      distanceKm !== null ? `${formatDistance(distanceKm, distanceUnit)} away` : null,
      heardAt ? `heard ${ago(heardAt)}` : null,
      selectedCount > 0 ? `added${selectedCount > 1 ? ` ${selectedCount} times` : ''}` : null,
    ].filter(Boolean);
    const matchedByKey = query !== '' && contact.public_key.toLowerCase().startsWith(query);
    if (matchedByKey || details.length === 0) details.unshift(getShortKey(contact.public_key));
    const isFavorite = favoriteKeys.includes(contact.public_key);
    return (
      <div
        key={contact.public_key}
        className={cn(
          'flex w-full items-center rounded-md transition-colors hover:bg-accent',
          selectedCount > 0 && 'bg-primary/10'
        )}
      >
        <div
          role="button"
          tabIndex={0}
          aria-label={`Add repeater ${displayName}`}
          title={contact.public_key}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-2 text-left"
          onClick={() => handleAddRepeater(contact.public_key)}
          onKeyDown={handleKeyboardActivate}
        >
          <Plus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{displayName}</div>
            <div className="truncate text-xs text-muted-foreground">{details.join(' · ')}</div>
          </div>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-11 w-11 shrink-0 text-muted-foreground"
          aria-label={`${isFavorite ? 'Remove' : 'Add'} ${displayName} ${isFavorite ? 'from' : 'to'} trace favorites`}
          title={isFavorite ? 'Remove from trace favorites' : 'Add to trace favorites'}
          aria-pressed={isFavorite}
          onClick={() => toggleFavorite(contact.public_key)}
        >
          <Star className={cn('h-4 w-4', isFavorite && 'fill-current text-favorite')} />
        </Button>
      </div>
    );
  };

  const hasPath = draftHops.length > 0;
  const hopIds = pathHops.map((hop) => (hop.kind === 'repeater' ? hop.publicKey : hop.hopHex));
  const returnsSameWay = hopIds.every((id, i) => id === hopIds[hopIds.length - 1 - i]);
  const heading = 'text-xs font-medium text-muted-foreground';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">Trace</h2>
        <p className="mt-1 hidden text-sm text-muted-foreground lg:block">
          Send a trace through one or more repeaters and back, to see how well each one hears the
          one before it.
        </p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <section
          className={cn(
            'flex flex-col gap-3 p-4 lg:w-96 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-border',
            hasPath && !addingHop && 'hidden lg:flex'
          )}
          aria-label="Repeaters"
        >
          {hasPath ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="-ml-3 self-start lg:hidden"
              onClick={() => setAddingHop(false)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
              Back to the path
            </Button>
          ) : null}
          <div>
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search repeaters"
              aria-label="Search repeaters"
            />
            {showAll ? (
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Sort by">
                {(
                  [
                    ['distance', 'Dist.', 'Closest first'],
                    ['recent', 'Heard', 'Most recently heard first'],
                    ['alpha', 'A/Z', 'Sort alphabetically'],
                  ] as const
                ).map(([value, label, description]) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={sort === value ? 'default' : 'outline'}
                    aria-pressed={sort === value}
                    disabled={value === 'distance' && !canSortByDistance}
                    title={
                      value === 'distance' && !canSortByDistance
                        ? 'Your radio has no location set'
                        : description
                    }
                    onClick={() => setSortMode(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
          {showAll ? (
            <div className="-mx-2">{listedRepeaters.map(renderRepeater)}</div>
          ) : (
            <>
              {favorites.length > 0 ? (
                <div>
                  <h3 className={heading}>Favorites</h3>
                  <div className="-mx-2 mt-1">{favorites.map(renderRepeater)}</div>
                </div>
              ) : repeaters.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Star the ones you trace often to keep them at the top.
                </p>
              ) : null}
              {nearest.length > 0 ? (
                <div>
                  <h3 className={heading}>
                    {sort === 'distance'
                      ? 'Nearest'
                      : sort === 'recent'
                        ? 'Heard lately'
                        : 'Other repeaters'}
                  </h3>
                  <div className="-mx-2 mt-1">{nearest.map(renderRepeater)}</div>
                </div>
              ) : null}
            </>
          )}
          {listedRepeaters.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              {query ? 'No repeaters matched this search.' : 'No repeaters heard yet.'}
            </p>
          ) : null}
          {showAll && filteredRepeaters.length > MAX_RENDERED_REPEATERS ? (
            <p className="text-center text-xs text-muted-foreground">
              Showing the first {MAX_RENDERED_REPEATERS} of {filteredRepeaters.length} repeaters.
              Search to narrow the list.
            </p>
          ) : null}
          {query === '' ? (
            <div className="-ml-3 flex flex-wrap">
              {repeaters.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-expanded={browseAll}
                  onClick={() => setBrowseAll((open) => !open)}
                >
                  {browseAll ? 'Show fewer' : `Browse all ${repeaters.length}`}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => setCustomDialogOpen(true)}
              >
                Add by key prefix
              </Button>
            </div>
          ) : null}
        </section>

        <section
          className={cn(
            'flex flex-col gap-4 p-4 lg:min-w-0 lg:flex-1 lg:overflow-y-auto',
            // On a phone the recent traces come first: one tap runs one again.
            !hasPath && 'order-first pb-0 lg:order-none lg:pb-4',
            hasPath && addingHop && 'hidden lg:flex'
          )}
          aria-label="Path"
        >
          {viaChoices.length > 0 ? (
            <div
              className={cn('flex max-w-xl items-center gap-3', hasPath && 'hidden lg:flex')}
              title="This repeater becomes the first and the last hop of every trace"
            >
              <label htmlFor="trace-via" className="shrink-0 text-sm">
                Always go through
              </label>
              <select
                id="trace-via"
                value={viaKey ?? ''}
                onChange={(event) => handleViaChange(event.target.value)}
                className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">No repeater</option>
                {viaChoices.map((contact) => (
                  <option key={contact.public_key} value={contact.public_key}>
                    {getContactDisplayName(contact.name, contact.public_key, contact.last_advert)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {hasPath ? (
            <div className="max-w-xl space-y-4 lg:rounded-lg lg:border lg:border-border lg:bg-card lg:p-4">
              <div className={cn('relative', loading && 'trace-running')}>
                {loading ? <span className="trace-pulse" aria-hidden="true" /> : null}
                <TraceNodeRow
                  title={localRadioName}
                  hint={localRadioKey ?? undefined}
                  subtitle="start"
                  fixed
                />
                {via.before ? renderViaRow(0) : null}
                {draftHops.map((hop, index) => {
                  const pathIndex = index + (via.before ? 1 : 0);
                  const contact =
                    hop.kind === 'repeater' ? (repeatersByKey.get(hop.publicKey) ?? null) : null;
                  const displayName =
                    hop.kind === 'repeater'
                      ? getContactDisplayName(
                          contact?.name,
                          hop.publicKey,
                          contact?.last_advert ?? null
                        )
                      : 'Custom hop';
                  const subtitle =
                    hop.kind === 'custom'
                      ? `${hop.hopHex.toUpperCase()} (${hop.hopBytes}-byte)`
                      : undefined;
                  return (
                    <div key={hop.id}>
                      <TraceLink snr={snrAt(pathIndex)} index={pathIndex} />
                      <TraceNodeRow
                        title={displayName}
                        subtitle={subtitle}
                        hint={hop.kind === 'repeater' ? hop.publicKey : undefined}
                        badge={String(pathIndex + 1)}
                        at={(pathIndex + 1) / (pathHops.length + 1)}
                        actions={
                          <>
                            {draftHops.length > 1 ? (
                              <>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-9 w-9 text-muted-foreground"
                                  aria-label={`Move ${displayName} up`}
                                  onClick={() => handleMoveHop(index, -1)}
                                  disabled={index === 0}
                                >
                                  <ArrowUp className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-9 w-9 text-muted-foreground"
                                  aria-label={`Move ${displayName} down`}
                                  onClick={() => handleMoveHop(index, 1)}
                                  disabled={index === draftHops.length - 1}
                                >
                                  <ArrowDown className="h-4 w-4" />
                                </Button>
                              </>
                            ) : null}
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-9 w-9 text-muted-foreground"
                              aria-label={`Remove ${displayName}`}
                              onClick={() => handleRemoveHop(hop.id)}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </>
                        }
                      />
                    </div>
                  );
                })}
                {via.after ? renderViaRow(pathHops.length - 1) : null}
                <TraceLink snr={snrAt(pathHops.length)} index={pathHops.length} />
                <TraceNodeRow
                  title={localRadioName}
                  hint={localRadioKey ?? undefined}
                  subtitle="back"
                  at={1}
                  fixed
                />
              </div>
              {error ? (
                <div
                  role="alert"
                  className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </div>
              ) : null}
              {result ? (
                <p role="status" className="text-sm">
                  The trace came back.
                  {weakest
                    ? ` Weakest link: ${nodeNameAt(weakest.index - 1)} to ${nodeNameAt(weakest.index)}, ${formatSNR(weakest.snr)}.`
                    : ''}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  className="h-11 w-full lg:h-10 lg:w-auto"
                  onClick={handleRunTrace}
                  disabled={loading}
                >
                  {loading ? 'Tracing...' : result ? 'Trace again' : 'Send trace'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 lg:hidden"
                  onClick={() => setAddingHop(true)}
                >
                  Add hop
                </Button>
                {draftHops.length > 1 && !returnsSameWay ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1 lg:flex-none"
                    onClick={handleReverseLink}
                    title="Add the same hops in reverse, to come back the same way"
                  >
                    Return the same way
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 lg:flex-none"
                  onClick={() => {
                    setDraftHops([]);
                    setAddingHop(false);
                    clearPendingResult();
                  }}
                >
                  Clear
                </Button>
              </div>
            </div>
          ) : (
            <p className="hidden text-sm text-muted-foreground lg:block">
              Pick a repeater to trace.
            </p>
          )}
          {recentTraces.length > 0 ? (
            <div className={cn('max-w-xl', hasPath && 'hidden lg:block')}>
              <div className="flex items-center justify-between">
                <h3 className={heading}>Recent traces</h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="-mr-3 text-xs text-muted-foreground"
                  aria-label="Clear all recent traces"
                  onClick={() => keepRecentTraces([])}
                >
                  Clear all
                </Button>
              </div>
              <ul
                className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card"
                aria-label="Recent traces"
              >
                {recentTraces.map((trace, i) => {
                  const fullLabel = trace.hops
                    .map((h) =>
                      h.kind === 'repeater' && h.publicKey
                        ? `${h.displayName} (${h.publicKey.slice(0, 12)})`
                        : h.displayName
                    )
                    .join(' → ');
                  const { title, detail } = describeTrace(trace);
                  const signal =
                    typeof trace.weakestSnr === 'number'
                      ? SIGNAL[snrQuality(trace.weakestSnr)]
                      : null;
                  return (
                    // A phone shows the last 3, to leave room for the repeaters.
                    <li
                      key={traceId(trace)}
                      className={cn('items-center', i < 3 ? 'flex' : 'hidden lg:flex')}
                    >
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 text-left transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={loading}
                        title={`Run again: ${fullLabel}`}
                        aria-label={`Run again: ${fullLabel}`}
                        onClick={() => handleLoadRecentTrace(trace)}
                      >
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
                          aria-hidden="true"
                        >
                          <RotateCw className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{title}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {trace.ranAt ? `${ago(trace.ranAt / 1000)} · ` : ''}
                            {detail}
                          </span>
                        </span>
                        {signal ? (
                          <span
                            className={cn('flex shrink-0 items-center gap-2', signal.className)}
                            title="Weakest signal on the way"
                          >
                            <SignalBars bars={signal.bars} />
                            <span className="font-mono text-xs">{formatSNR(trace.weakestSnr)}</span>
                          </span>
                        ) : null}
                      </button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-11 w-11 shrink-0 text-muted-foreground"
                        aria-label={`Delete recent trace: ${title}`}
                        title="Delete"
                        onClick={() => keepRecentTraces(recentTraces.filter((t) => t !== trace))}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </section>
      </div>

      <Dialog open={customDialogOpen} onOpenChange={setCustomDialogOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Custom path hop</DialogTitle>
            <DialogDescription>
              Add a raw repeater prefix as a 1-byte, 2-byte, or 4-byte hop. Once you add a custom
              hop, all later custom hops must use the same byte width.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <div className="text-sm font-medium">Hop width</div>
              <div className="flex flex-wrap gap-2">
                {([1, 2, 4] as const).map((value) => {
                  const locked = customHopBytesLocked !== null && customHopBytesLocked !== value;
                  const active = (customHopBytesLocked ?? customHopBytesDraft) === value;
                  return (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      disabled={locked}
                      onClick={() => setCustomHopBytesDraft(value)}
                    >
                      {value}-byte
                    </Button>
                  );
                })}
              </div>
              {customHopBytesLocked !== null ? (
                <p className="text-xs text-muted-foreground">
                  Custom hops are locked to {customHopBytesLocked}-byte prefixes for this trace.
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="custom-hop-hex">
                Repeater prefix
              </label>
              <Input
                id="custom-hop-hex"
                value={customHopHexDraft}
                onChange={(event) =>
                  setCustomHopHexDraft(normalizeCustomHopHex(event.target.value))
                }
                placeholder={`${(customHopBytesLocked ?? customHopBytesDraft) * 2} hex chars`}
              />
              <p className="text-xs text-muted-foreground">
                Enter exactly {(customHopBytesLocked ?? customHopBytesDraft) * 2} hex characters.
              </p>
              {customHopError ? (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {customHopError}
                </div>
              ) : null}
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="secondary" onClick={() => setCustomDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={handleAddCustomHop}>
              Add custom hop
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
