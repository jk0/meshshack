import { useEffect, useState } from 'react';

import { api } from '../../api';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import type { HeardDirectResponse } from '../../types';
import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import { formatDistance } from '../../utils/pathUtils';
import { getContactDisplayName } from '../../utils/pubkey';

const DAYS = 7;

function kind(type: number): string {
  if (type === CONTACT_TYPE_REPEATER) return 'Repeater';
  if (type === CONTACT_TYPE_ROOM) return 'Room';
  return 'Node';
}

/**
 * Nodes this radio heard advertise with no repeater in between: its direct
 * neighbours, and the repeaters everything else reaches it through.
 */
export function HeardDirectPanel() {
  const { distanceUnit } = useDistanceUnit();
  const [data, setData] = useState<HeardDirectResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getHeardDirect(DAYS).then(
      (result) => !cancelled && setData(result),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) return <p className="text-sm text-muted-foreground">Could not load the list.</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (data.nodes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing heard directly in the last {data.days} days.
      </p>
    );
  }

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        Nodes whose adverts reached this radio with no repeater in between, in the last {data.days}{' '}
        days. These are your direct neighbours: everything else reaches you through one of them. SNR
        is the best signal of messages heard straight from the node (higher is better).
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground">
              <th className="pb-1 text-left font-normal">Name</th>
              <th className="pb-1 text-left font-normal">Type</th>
              <th className="pb-1 text-right font-normal">Adverts</th>
              <th
                className="pb-1 text-right font-normal"
                title="Best signal-to-noise of its messages heard direct"
              >
                SNR
              </th>
              <th className="hidden pb-1 text-right font-normal sm:table-cell">Distance</th>
              <th className="pb-1 pl-3 text-right font-normal">Last heard</th>
            </tr>
          </thead>
          <tbody>
            {data.nodes.map((node) => (
              <tr key={node.public_key}>
                <td className="max-w-[10rem] truncate py-1" title={node.public_key}>
                  {getContactDisplayName(node.name, node.public_key, null)}
                </td>
                <td className="py-1 text-muted-foreground">{kind(node.type)}</td>
                <td className="py-1 text-right tabular-nums">{node.heard_count}</td>
                <td className="py-1 text-right tabular-nums">
                  {node.direct_snr === null ? '–' : `${node.direct_snr.toFixed(1)} dB`}
                </td>
                <td className="hidden py-1 text-right tabular-nums text-muted-foreground sm:table-cell">
                  {node.distance_km === null ? '–' : formatDistance(node.distance_km, distanceUnit)}
                </td>
                <td className="py-1 pl-3 text-right tabular-nums text-muted-foreground">
                  {formatShortAgo(node.last_heard)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
