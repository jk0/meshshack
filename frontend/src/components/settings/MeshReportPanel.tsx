import { useEffect, useState, type ReactNode } from 'react';

import { api } from '../../api';
import { useSavedSetting } from '../../hooks/useSavedSetting';
import type { MeshReport, ReportNode } from '../../types';
import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM } from '../../types';
import { formatShortAgo } from '../../utils/messageParser';
import { Button } from '../ui/button';
import { StatTile, useShortList } from './StatPieces';

const PERIODS = [
  { days: 1, label: 'Day' },
  { days: 7, label: 'Week' },
  { days: 30, label: 'Month' },
] as const;

function hops(count: number): string {
  if (count === 0) return 'direct';
  return `${count} ${count === 1 ? 'hop' : 'hops'}`;
}

function kind(type: number): string {
  if (type === CONTACT_TYPE_REPEATER) return 'repeater';
  if (type === CONTACT_TYPE_ROOM) return 'room';
  return '';
}

function Section({ title, children }: { title: string; children: ReactNode[] }) {
  const [shown, more] = useShortList(children, 'Show more');
  return (
    <div>
      <h4 className="mb-1 text-sm font-medium">{title}</h4>
      {children.length === 0 ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <ul className="space-y-1 text-sm">{shown}</ul>
      )}
      {more}
    </div>
  );
}

/** "+9% vs week before"; nothing without a period to compare with. */
function change(now: number, before: number, days: number): string | null {
  if (before === 0) return null;
  const percent = Math.round((100 * (now - before)) / before);
  const period = PERIODS.find((p) => p.days === days)?.label.toLowerCase() ?? 'period';
  return `${percent > 0 ? '+' : ''}${percent}% vs ${period} before`;
}

function Row({ name, detail }: { name: string; detail: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 truncate">{name}</span>
      <span className="flex-shrink-0 tabular-nums text-muted-foreground">{detail}</span>
    </li>
  );
}

function nodeRows(nodes: ReportNode[], total: number): ReactNode[] {
  const rows: ReactNode[] = nodes.map((node) => (
    <Row
      key={node.public_key}
      name={node.name}
      detail={[
        kind(node.type),
        node.last_seen === null ? '' : `heard ${formatShortAgo(node.last_seen)}`,
      ]
        .filter(Boolean)
        .join(', ')}
    />
  ));
  if (total > nodes.length) {
    rows.push(
      <li key="more" className="text-muted-foreground">
        and {total - nodes.length} more
      </li>
    );
  }
  return rows;
}

/** What happened on the mesh lately, and what changed, as this radio heard it. */
export function MeshReportPanel() {
  const [days, setDays] = useSavedSetting<number>('meshshack-mesh-report-days', 7, (value) =>
    PERIODS.some((period) => period.days === value)
  );
  const [report, setReport] = useState<MeshReport | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    // The last period's numbers must not stand under the new period's name.
    setReport(null);
    api.getMeshReport(days).then(
      (result) => !cancelled && setReport(result),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [days]);

  return (
    <div className="space-y-4">
      <div className="flex gap-1" role="group" aria-label="Period">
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
        <p className="text-sm text-muted-foreground">Could not load the report.</p>
      ) : !report ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <StatTile
              value={report.channel_messages}
              label="Channel messages"
              note={change(report.channel_messages, report.channel_messages_before, days)}
            />
            <StatTile value={report.direct_messages} label="Direct messages" />
            <StatTile value={report.mentions} label="Mentions" />
          </div>
          {report.top_channels.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Busiest: {report.top_channels.map((c) => `${c.name} (${c.count})`).join(', ')}
            </p>
          )}
          <Section title={`New nodes (${report.new_count})`}>
            {nodeRows(report.new_nodes, report.new_count)}
          </Section>
          <Section title={`Gone quiet (${report.quiet_count})`}>
            {nodeRows(report.quiet_nodes, report.quiet_count)}
          </Section>
          <Section title="Route changes">
            {report.route_changes.map((route) => (
              <Row
                key={route.public_key}
                name={route.name}
                detail={`${hops(route.before)} → ${hops(route.after)}`}
              />
            ))}
          </Section>
          <Section title="Repeaters carrying more or less">
            {report.relay_changes.map((relay) => (
              <Row
                key={relay.public_key ?? relay.name}
                name={relay.name}
                detail={`${relay.before}% → ${relay.after}%`}
              />
            ))}
          </Section>
        </>
      )}
    </div>
  );
}
