import { useEffect, useState } from 'react';

import { api } from '../../api';
import type { RelayHistoryDay } from '../../types';

const DAYS = 14;

/**
 * One repeater's daily share of the channel traffic this radio heard through
 * repeaters, over the last two weeks: a fade shows up as a falling run of bars.
 */
export function RelayHistoryChart({
  prefix,
  publicKey,
  name,
}: {
  prefix: string;
  publicKey: string | null;
  name: string;
}) {
  const [days, setDays] = useState<RelayHistoryDay[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getRepeaterRelayHistory(prefix, publicKey, DAYS).then(
      (result) => !cancelled && setDays(result.days),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [prefix, publicKey]);

  if (failed) return <p className="text-xs text-muted-foreground">Could not load history.</p>;
  if (!days) return <p className="text-xs text-muted-foreground">Loading…</p>;

  const width = 280;
  const height = 64;
  const gap = 2;
  const barWidth = (width - gap * (days.length - 1)) / days.length;
  const shares = days.map((d) => (d.total > 0 ? d.count / d.total : null));
  const label = (day: RelayHistoryDay, value: number | null) =>
    `${new Date(day.start * 1000 + 86400_000).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
    })}: ${value === null ? 'no traffic' : `${Math.round(value * 100)}% (${day.count} of ${day.total})`}`;

  return (
    <figure className="space-y-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-16 w-full max-w-sm"
        role="img"
        aria-label={`${name}: daily relay share, last ${days.length} days`}
      >
        {days.map((day, i) => {
          const value = shares[i];
          const barHeight = value === null ? 2 : Math.max(2, value * (height - 2));
          return (
            <rect
              key={day.start}
              x={i * (barWidth + gap)}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={1}
              className={value === null ? 'fill-muted' : 'fill-primary/70'}
            >
              <title>{label(day, value)}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="text-xs text-muted-foreground">
        Daily share of channel messages heard through {name}, last {days.length} days (newest on the
        right). Hover a bar for the numbers.
      </figcaption>
    </figure>
  );
}
