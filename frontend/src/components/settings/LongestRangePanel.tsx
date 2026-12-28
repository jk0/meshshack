import { useEffect, useState } from 'react';

import { api } from '../../api';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import { useHeardDirectKeys } from '../../hooks/useHeardDirectKeys';
import { useSavedSetting } from '../../hooks/useSavedSetting';
import type { Contact, LongestRangeEntry, LongestRangeResponse, RadioConfig } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import {
  formatDistance,
  resolvePath,
  senderInfoFromContact,
  unknownSenderInfo,
  type ResolvedPath,
  type SenderInfo,
} from '../../utils/pathUtils';
import { RouteMapDialog } from '../RouteMapDialog';
import { HopRow, isPeriod, PeriodButtons } from './HopList';

const NO_CONTACTS: Contact[] = [];

/** Fixed nodes heard from far away over few hops, the longest average link first. */
export function LongestRangePanel({
  contacts = NO_CONTACTS,
  config = null,
}: {
  contacts?: Contact[];
  config?: RadioConfig | null;
}) {
  const { distanceUnit } = useDistanceUnit();
  const [days, setDays] = useSavedSetting<number>('meshshack-longest-range-days', 0, isPeriod);
  const [result, setResult] = useState<LongestRangeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapped, setMapped] = useState<{ resolved: ResolvedPath; senderInfo: SenderInfo } | null>(
    null
  );
  const heardDirectKeys = useHeardDirectKeys(true);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setResult(null);
    api.getLongestRange(days).then(
      (answer) => !cancelled && setResult(answer),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [days]);

  const showRoute = (entry: LongestRangeEntry, name: string) => {
    const contact = contacts.find((c) => c.public_key === entry.public_key);
    const senderInfo = contact
      ? senderInfoFromContact(contact, name)
      : unknownSenderInfo(name, entry.public_key);
    const { path, path_len } = entry.path;
    setMapped({
      senderInfo,
      resolved: resolvePath(path, senderInfo, contacts, config, path_len, heardDirectKeys),
    });
  };

  const note = failed
    ? 'Could not load the list.'
    : !result
      ? 'Loading…'
      : !result.located
        ? "Set this radio's location, and keep it connected, to measure distances."
        : result.entries.length === 0
          ? 'No adverts heard from a node that shares its location.'
          : null;

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        Repeaters, room servers and sensors heard from far away over few hops, by the average
        distance of each link on the way. Only nodes that share their location count, and one with a
        wrong location can rank too high. People are left out because they move around.
      </p>
      <PeriodButtons label="Period for longest range" days={days} onChange={setDays} />
      {note ? (
        <p className="text-sm text-muted-foreground">{note}</p>
      ) : (
        <ol className="divide-y divide-border">
          {result?.entries.map((entry) => {
            const name = entry.name || entry.public_key.slice(0, 12);
            return (
              <HopRow
                key={entry.public_key}
                hops={entry.hops}
                name={name}
                details={[
                  `${formatDistance(entry.distance_km, distanceUnit)} away`,
                  entry.hops > 0
                    ? `${formatDistance(entry.km_per_link, distanceUnit)} per link`
                    : 'heard directly',
                  formatShortAgo(entry.path.received_at),
                ]}
                onMap={() => showRoute(entry, name)}
              />
            );
          })}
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
