import { useEffect, useMemo, useState } from 'react';

import { api } from '../../api';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import { useHeardDirectKeys } from '../../hooks/useHeardDirectKeys';
import { useSavedSetting } from '../../hooks/useSavedSetting';
import type { Contact, MostHopsEntry, RadioConfig } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import {
  calculateDistance,
  formatDistance,
  isValidLocation,
  resolvePath,
  senderInfoFromContact,
  unknownSenderInfo,
  type ResolvedPath,
  type SenderInfo,
} from '../../utils/pathUtils';
import { RouteMapDialog } from '../RouteMapDialog';
import { Button } from '../ui/button';

const PERIODS = [
  { days: 7, label: 'Week' },
  { days: 30, label: 'Month' },
  { days: 0, label: 'All' },
] as const;

const NO_CONTACTS: Contact[] = [];

function senderOf(entry: MostHopsEntry, contacts: Contact[]): SenderInfo {
  const contact =
    (entry.sender_key && contacts.find((c) => c.public_key === entry.sender_key)) ||
    (entry.sender_name && contacts.find((c) => c.name === entry.sender_name)) ||
    null;
  const name = entry.sender_name || contact?.name || entry.sender_key?.slice(0, 12) || 'Unknown';
  return contact
    ? senderInfoFromContact(contact, name)
    : unknownSenderInfo(name, entry.sender_key ?? '');
}

/** How far away the sender is, or else the part of the route that can be measured. */
function distanceText(
  { sender, receiver, totalDistances, hasGaps }: ResolvedPath,
  format: (km: number) => string
): string | null {
  if (isValidLocation(sender.lat, sender.lon) && isValidLocation(receiver.lat, receiver.lon)) {
    const km = calculateDistance(sender.lat, sender.lon, receiver.lat, receiver.lon);
    if (km !== null) return `${format(km)} away`;
  }
  if (!totalDistances?.length || totalDistances[0] <= 0) return null;
  return `${hasGaps ? 'over ' : ''}${format(totalDistances[0])} of route`;
}

/** The messages that came through the most repeaters, one per sender. */
export function MostHopsPanel({
  contacts = NO_CONTACTS,
  config = null,
}: {
  contacts?: Contact[];
  config?: RadioConfig | null;
}) {
  const { distanceUnit } = useDistanceUnit();
  const [days, setDays] = useSavedSetting<number>('meshshack-most-hops-days', 0, (value) =>
    PERIODS.some((period) => period.days === value)
  );
  const [entries, setEntries] = useState<MostHopsEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapped, setMapped] = useState<{ resolved: ResolvedPath; senderInfo: SenderInfo } | null>(
    null
  );
  const heardDirectKeys = useHeardDirectKeys(true);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setEntries(null);
    api.getMostHops(days).then(
      (result) => !cancelled && setEntries(result.entries),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [days]);

  const rows = useMemo(
    () =>
      (entries ?? []).map((entry) => {
        const senderInfo = senderOf(entry, contacts);
        const { path, path_len } = entry.path;
        const resolved = resolvePath(path, senderInfo, contacts, config, path_len, heardDirectKeys);
        return { entry, senderInfo, resolved };
      }),
    [entries, contacts, config, heardDirectKeys]
  );

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        Messages that came through the most repeaters to reach this radio: the longest route of each
        sender. A distance shows when the sender, or enough of the repeaters, share their location.
      </p>
      <div className="mb-2 flex gap-1" role="group" aria-label="Period for most hops">
        {PERIODS.map((period) => (
          <Button
            key={period.days}
            type="button"
            size="sm"
            variant={days === period.days ? 'secondary' : 'ghost'}
            aria-pressed={days === period.days}
            onClick={() => setDays(period.days)}
          >
            {period.label}
          </Button>
        ))}
      </div>
      {failed ? (
        <p className="text-sm text-muted-foreground">Could not load the list.</p>
      ) : !entries ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No messages through a repeater yet.</p>
      ) : (
        <ol className="divide-y divide-border">
          {rows.map(({ entry, senderInfo, resolved }) => (
            <li key={entry.message_id} className="flex items-center gap-3 py-2 text-sm">
              <div className="w-10 flex-shrink-0 text-center">
                <div className="text-lg font-bold leading-none tabular-nums">{entry.hops}</div>
                <div className="text-[0.625rem] text-muted-foreground">
                  {entry.hops === 1 ? 'hop' : 'hops'}
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{senderInfo.name}</div>
                <div className="text-xs text-muted-foreground">
                  {[
                    entry.type === 'PRIV' && !entry.conversation_name
                      ? 'Direct message'
                      : entry.conversation_name || 'Unknown channel',
                    distanceText(resolved, (km) => formatDistance(km, distanceUnit)),
                    formatShortAgo(entry.path.received_at),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="flex-shrink-0"
                aria-label={`Map route from ${senderInfo.name}`}
                onClick={() => setMapped({ resolved, senderInfo })}
              >
                Map route
              </Button>
            </li>
          ))}
        </ol>
      )}
      <RouteMapDialog
        title={mapped ? `Route from ${mapped.senderInfo.name}` : undefined}
        route={mapped}
        onClose={() => setMapped(null)}
      />
    </div>
  );
}
