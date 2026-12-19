import { Fragment, useEffect, useState } from 'react';

import { api } from '../../api';
import type { RepeaterHealthResponse, RepeaterRelayHealthEntry } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import { cn } from '@/lib/utils';
import { RelayHistoryChart } from './RelayHistoryChart';

function share(count: number, total: number): string {
  return total > 0 ? `${Math.round((100 * count) / total)}%` : '–';
}

function StatusLabel({ entry }: { entry: RepeaterRelayHealthEntry }) {
  if (entry.status === 'quiet') {
    return <span className="font-medium text-warning">Much lower than usual</span>;
  }
  if (entry.status === 'ok') return <span className="text-success">Normal</span>;
  return <span className="text-muted-foreground">Not enough data</span>;
}

/**
 * Share of the channel traffic this radio hears that arrives through each
 * repeater, now against the week before. Computed from stored paths; nothing
 * is sent over the radio.
 */
export function RepeaterHealthPanel() {
  const [data, setData] = useState<RepeaterHealthResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.getRepeaterHealth().then(
      (result) => !cancelled && setData(result),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) {
    return <p className="text-sm text-muted-foreground">Could not load repeater health.</p>;
  }
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (data.repeaters.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No channel messages heard through repeaters yet.
      </p>
    );
  }

  return (
    <div>
      <p className="mb-2 text-xs text-muted-foreground">
        Share of channel messages heard through each repeater in the last {data.recent_hours} hours,
        against the {data.baseline_days} days before. A repeater that suddenly carries much less
        than usual may be deaf or offline. You also get an alert when that happens. Select a
        repeater to see its last two weeks.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground">
              <th className="pb-1 text-left font-normal">Repeater</th>
              <th className="pb-1 text-right font-normal">Usual</th>
              <th className="pb-1 text-right font-normal">Now</th>
              <th className="hidden pb-1 text-right font-normal sm:table-cell">Last relayed</th>
              <th className="pb-1 pl-3 text-right font-normal">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.repeaters.map((entry) => (
              <Fragment key={entry.prefix}>
                <tr className={cn(entry.status === 'quiet' && 'bg-warning/10')}>
                  <td
                    className="max-w-[10rem] truncate py-1"
                    title={entry.public_key ?? entry.prefix}
                  >
                    <button
                      type="button"
                      className="max-w-full truncate text-left hover:underline"
                      aria-expanded={expanded === entry.prefix}
                      onClick={() =>
                        setExpanded((current) => (current === entry.prefix ? null : entry.prefix))
                      }
                    >
                      {entry.name ?? <span className="font-mono text-xs">{entry.prefix}</span>}
                    </button>
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {share(entry.baseline_count, entry.baseline_total)}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {share(entry.recent_count, entry.recent_total)}
                  </td>
                  <td className="hidden py-1 text-right tabular-nums text-muted-foreground sm:table-cell">
                    {entry.last_relayed_at ? formatShortAgo(entry.last_relayed_at) : '–'}
                  </td>
                  <td className="py-1 pl-3 text-right text-xs">
                    <StatusLabel entry={entry} />
                  </td>
                </tr>
                {expanded === entry.prefix && (
                  <tr>
                    <td colSpan={5} className="pb-3 pt-1">
                      <RelayHistoryChart
                        prefix={entry.prefix}
                        publicKey={entry.public_key}
                        name={entry.name ?? entry.prefix}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
