import { useState, useEffect, type ReactNode } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  Cell,
} from 'recharts';
import { useSavedSetting } from '../../hooks/useSavedSetting';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { ChannelsHeardPanel } from './ChannelsHeardPanel';
import { HeardDirectPanel } from './HeardDirectPanel';
import { MeshReportPanel } from './MeshReportPanel';
import { LongestRangePanel } from './LongestRangePanel';
import { MostHopsPanel } from './MostHopsPanel';
import { RepeaterHealthPanel } from './RepeaterHealthPanel';
import { StatSection, StatTile } from './StatPieces';
import { api } from '../../api';
import type { Contact, RadioConfig, RegionScopeStats, StatisticsResponse } from '../../types';

function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}

/**
 * Regional flood-scope adoption. Deliberately shows fractions rather than bare
 * percentages: with adoption this sparse, "3 of 117" communicates the sample
 * size that "2.6%" hides.
 */
function RegionScopeStatsPanel({ stats }: { stats: RegionScopeStats }) {
  // Corrupt RF captures land in the packet table with random headers, some of
  // which claim to be region-scoped. At or below the measured floor there is
  // nothing to report but noise, so withhold the percentage and say so.
  const floor = stats.false_positive_floor;
  const withinNoise = stats.scoped_messages <= floor;
  // Real-world scoping is currently rare enough that the share rounds to "0.0%",
  // which reads as a broken widget. Below that resolution the fraction alone is
  // the honest presentation.
  const showTrafficPct = stats.total_messages > 0 && !withinNoise && stats.scoped_pct >= 0.05;

  return (
    <StatSection
      title="Region Scope (24h)"
      help="How much local traffic uses regional flood scoping. Traffic covers all channel messages heard, including channels you have no key for; senders only counts channels you can decrypt, so the two use different denominators and will not match."
    >
      <div className="space-y-2">
        <div className="flex justify-between items-center gap-4">
          <span className="text-sm text-muted-foreground">Scoped messages</span>
          <span className="font-medium text-right">
            {stats.scoped_messages.toLocaleString()} of {stats.total_messages.toLocaleString()}
            {showTrafficPct && (
              <span className="text-muted-foreground"> ({formatPercent(stats.scoped_pct)})</span>
            )}
          </span>
        </div>
        <div className="flex justify-between items-center gap-4">
          <span className="text-sm text-muted-foreground">Senders using regions</span>
          <span className="font-medium text-right">
            {stats.scoped_senders.toLocaleString()} of {stats.total_senders.toLocaleString()}
            {stats.total_senders > 0 && (
              <span className="text-muted-foreground">
                {' '}
                ({formatPercent(stats.scoped_senders_pct)})
              </span>
            )}
          </span>
        </div>
      </div>
      {floor > 0 && stats.scoped_messages > 0 && (
        <p className="text-[0.8125rem] text-muted-foreground mt-2">
          {withinNoise
            ? `Scoped message count is at or below the estimated false-positive floor (${floor.toFixed(0)}) from corrupt packet captures, so it is not evidence of regional adoption.`
            : `Includes an estimated ${floor.toFixed(0)} false positives from corrupt packet captures.`}{' '}
          The sender count is unaffected — it requires successful decryption.
        </p>
      )}
      {stats.total_messages === 0 && (
        <p className="text-sm text-muted-foreground mt-2">
          No channel messages heard in the last 24 hours.
        </p>
      )}
    </StatSection>
  );
}

const CHANNEL_BAR_COLORS = ['#0ea5e9', '#10b981', '#f59e0b', '#f43f5e', '#8b5cf6'];

const TOOLTIP_STYLE = {
  contentStyle: {
    backgroundColor: 'hsl(var(--popover))',
    border: '1px solid hsl(var(--border))',
    borderRadius: '6px',
    fontSize: '11px',
    color: 'hsl(var(--popover-foreground))',
  },
  itemStyle: { color: 'hsl(var(--popover-foreground))' },
  labelStyle: { color: 'hsl(var(--muted-foreground))' },
} as const;

function formatTime(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatDateTime(ts: number): string {
  const d = new Date(ts * 1000);
  return (
    d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  );
}

function PacketsPerHourChart({ buckets }: { buckets: { timestamp: number; count: number }[] }) {
  // Fill gaps so hours with zero packets still appear on the chart
  const filled: { timestamp: number; count: number }[] = [];
  if (buckets.length > 0) {
    const first = buckets[0].timestamp;
    const last = buckets[buckets.length - 1].timestamp;
    const byTs = new Map(buckets.map((b) => [b.timestamp, b.count]));
    for (let ts = first; ts <= last; ts += 3600) {
      filled.push({ timestamp: ts, count: byTs.get(ts) ?? 0 });
    }
  }

  const data = filled.map((b, i) => ({
    idx: i,
    label: formatDateTime(b.timestamp),
    count: b.count,
  }));

  // Show ~6 evenly-spaced tick labels
  const tickCount = Math.min(6, data.length);
  const tickIndices: number[] = [];
  if (data.length > 1) {
    for (let i = 0; i < tickCount; i++) {
      tickIndices.push(Math.round((i / (tickCount - 1)) * (data.length - 1)));
    }
  }

  return (
    <ResponsiveContainer width="100%" height={140}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="idx"
          type="number"
          domain={[0, data.length - 1]}
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickLine={false}
          axisLine={false}
          ticks={tickIndices}
          tickFormatter={(idx) => data[idx]?.label ?? ''}
        />
        <YAxis
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickLine={false}
          axisLine={false}
          allowDecimals={false}
        />
        <RechartsTooltip
          {...TOOLTIP_STYLE}
          cursor={{
            stroke: 'hsl(var(--muted-foreground))',
            strokeWidth: 1,
            strokeDasharray: '3 3',
          }}
          labelFormatter={(idx) => data[Number(idx)]?.label ?? ''}
          formatter={(value) => [`${Number(value).toLocaleString()} packets`, 'Count']}
        />
        <Area
          type="monotone"
          dataKey="count"
          stroke="#0ea5e9"
          fill="#0ea5e9"
          fillOpacity={0.15}
          strokeWidth={1.5}
          dot={false}
          activeDot={{ r: 4, fill: '#0ea5e9', strokeWidth: 2, stroke: 'hsl(var(--popover))' }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function NoiseFloorChart({
  samples,
}: {
  samples: { timestamp: number; noise_floor_dbm: number }[];
}) {
  const data = samples.map((s, i) => ({
    idx: i,
    time: formatTime(s.timestamp),
    noise_floor: s.noise_floor_dbm,
  }));

  const tickCount = Math.min(6, samples.length);
  const tickIndices: number[] = [];
  if (samples.length > 1) {
    for (let i = 0; i < tickCount; i++) {
      tickIndices.push(Math.round((i / (tickCount - 1)) * (samples.length - 1)));
    }
  }

  return (
    <ResponsiveContainer width="100%" height={120}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
        <XAxis
          dataKey="idx"
          type="number"
          domain={[0, samples.length - 1]}
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickLine={false}
          axisLine={false}
          ticks={tickIndices}
          tickFormatter={(idx) => data[idx]?.time ?? ''}
        />
        <YAxis
          tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
          tickLine={false}
          axisLine={false}
          domain={['dataMin - 5', 'dataMax + 5']}
          tickFormatter={(v) => `${v}`}
        />
        <RechartsTooltip
          {...TOOLTIP_STYLE}
          cursor={{
            stroke: 'hsl(var(--muted-foreground))',
            strokeWidth: 1,
            strokeDasharray: '3 3',
          }}
          labelFormatter={(idx) => data[Number(idx)]?.time ?? ''}
          formatter={(value) => [`${value} dBm`, 'Noise Floor']}
        />
        <Area
          type="linear"
          dataKey="noise_floor"
          baseValue="dataMin"
          stroke="#8b5cf6"
          fill="#8b5cf6"
          fillOpacity={0.15}
          strokeWidth={1.5}
          dot={false}
          activeDot={{ r: 4, fill: '#8b5cf6', strokeWidth: 2, stroke: 'hsl(var(--popover))' }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

const TABS = [
  ['overview', 'Overview'],
  ['nodes', 'Nodes'],
  ['range', 'Range'],
  ['channels', 'Channels'],
  ['radio', 'Radio'],
] as const;
type Tab = (typeof TABS)[number][0];
const TAB_CLASS = 'mt-4 space-y-4';

export function SettingsStatisticsSection({
  contacts,
  config,
  className,
}: {
  contacts?: Contact[];
  config?: RadioConfig | null;
  className?: string;
}) {
  const [tab, setTab] = useSavedSetting<Tab>('meshshack-statistics-tab', 'overview', (value) =>
    TABS.some(([key]) => key === value)
  );
  const [stats, setStats] = useState<StatisticsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setStatsLoading(true);
    setStatsError(false);
    api.getStatistics().then(
      (data) => {
        if (!cancelled) {
          setStats(data);
          setStatsLoading(false);
        }
      },
      () => {
        if (!cancelled) {
          setStatsError(true);
          setStatsLoading(false);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // The Nodes and Range tabs load their own numbers, and do not wait for these.
  const withStats = (draw: (loaded: StatisticsResponse) => ReactNode) =>
    stats ? (
      draw(stats)
    ) : (
      <div className="py-8 text-center text-muted-foreground">
        {statsError
          ? 'Failed to load statistics.'
          : statsLoading &&
            'Loading statistics... this can take a while if you have a lot of stored packets.'}
      </div>
    );

  return (
    <div className={className}>
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList className="grid w-full grid-cols-5" aria-label="Statistics">
          {TABS.map(([key, label]) => (
            <TabsTrigger key={key} value={key} className="px-1 text-xs sm:text-sm">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className={TAB_CLASS}>
          {withStats((stats) => (
            <>
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <StatTile value={stats.contact_count} label="Contacts" />
                <StatTile value={stats.repeater_count} label="Repeaters" />
                <StatTile value={stats.channel_count} label="Channels" />
                <StatTile value={stats.total_dms} label="Direct messages" />
                <StatTile value={stats.total_channel_messages} label="Channel messages" />
                <StatTile value={stats.total_outgoing} label="Sent" />
              </div>
              <StatSection title="Activity">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted-foreground">
                      <th className="text-left font-normal pb-1"></th>
                      <th className="text-right font-normal pb-1">1h</th>
                      <th className="text-right font-normal pb-1">24h</th>
                      <th className="text-right font-normal pb-1">7d</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="py-1">Contacts heard</td>
                      <td className="text-right py-1">{stats.contacts_heard.last_hour}</td>
                      <td className="text-right py-1">{stats.contacts_heard.last_24_hours}</td>
                      <td className="text-right py-1">{stats.contacts_heard.last_week}</td>
                    </tr>
                    <tr>
                      <td className="py-1">Repeaters heard</td>
                      <td className="text-right py-1">{stats.repeaters_heard.last_hour}</td>
                      <td className="text-right py-1">{stats.repeaters_heard.last_24_hours}</td>
                      <td className="text-right py-1">{stats.repeaters_heard.last_week}</td>
                    </tr>
                    <tr>
                      <td className="py-1">Known channels active</td>
                      <td className="text-right py-1">{stats.known_channels_active.last_hour}</td>
                      <td className="text-right py-1">
                        {stats.known_channels_active.last_24_hours}
                      </td>
                      <td className="text-right py-1">{stats.known_channels_active.last_week}</td>
                    </tr>
                  </tbody>
                </table>
              </StatSection>
              {stats.packets_per_hour_72h?.length > 0 && (
                <StatSection title="Packets per Hour (72h)">
                  <PacketsPerHourChart buckets={stats.packets_per_hour_72h} />
                </StatSection>
              )}
            </>
          ))}
        </TabsContent>

        <TabsContent value="nodes" className={TAB_CLASS}>
          <StatSection
            title="What changed on the mesh"
            help="Gone quiet means a node this radio heard often and has not heard for 3 days. Route changes cover repeaters and favorites, by the fewest hops their adverts took. Repeaters carrying more or less is the share of channel messages that reached this radio through each repeater."
          >
            <MeshReportPanel />
          </StatSection>
          <StatSection
            title="Heard directly"
            help="Nodes whose adverts reached this radio with no repeater in between, in the last 7 days. These are your direct neighbours: everything else reaches you through one of them. SNR is the best signal of messages heard straight from the node (higher is better)."
          >
            <HeardDirectPanel />
          </StatSection>
          <StatSection
            title="Repeater relay health"
            help="Share of channel messages heard through each repeater in the last 6 hours, against the 7 days before. A repeater that suddenly carries much less than usual may be deaf or offline. You can also get an alert when that happens. Select a repeater to see its last two weeks."
          >
            <RepeaterHealthPanel />
          </StatSection>
        </TabsContent>

        <TabsContent value="range" className={TAB_CLASS}>
          <StatSection
            title="Longest range, fewest hops"
            help="Repeaters, room servers and sensors heard from far away over few hops, by the average distance of each link on the way. Only nodes that share their location count, and one with a wrong location can rank too high. People are left out because they move around."
          >
            <LongestRangePanel contacts={contacts} config={config} />
          </StatSection>
          <StatSection
            title="Most hops heard"
            help="Messages that came through the most repeaters to reach this radio: the longest route of each sender. A distance shows when the sender, or enough of the repeaters, share their location."
          >
            <MostHopsPanel contacts={contacts} config={config} />
          </StatSection>
        </TabsContent>

        <TabsContent value="channels" className={TAB_CLASS}>
          {withStats(
            (stats) =>
              stats.busiest_channels_24h.length > 0 && (
                <StatSection title="Busiest Channels (24h)">
                  <ResponsiveContainer
                    width="100%"
                    height={stats.busiest_channels_24h.length * 28 + 8}
                  >
                    <BarChart
                      data={stats.busiest_channels_24h.map((ch) => ({
                        name: ch.channel_name,
                        messages: ch.message_count,
                      }))}
                      layout="vertical"
                      margin={{ top: 0, right: 4, bottom: 0, left: 0 }}
                      barCategoryGap="20%"
                    >
                      <XAxis type="number" hide />
                      <YAxis
                        type="category"
                        dataKey="name"
                        tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                        tickLine={false}
                        axisLine={false}
                        width={100}
                        // SVG text has no ellipsis: a long name lost its start.
                        tickFormatter={(name: string) =>
                          name.length > 15 ? `${name.slice(0, 14)}…` : name
                        }
                      />
                      <RechartsTooltip
                        {...TOOLTIP_STYLE}
                        cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
                        formatter={(value) => [`${Number(value).toLocaleString()} messages`, null]}
                      />
                      <Bar dataKey="messages" radius={[0, 4, 4, 0]} maxBarSize={16}>
                        {stats.busiest_channels_24h.map((_, i) => (
                          <Cell key={i} fill={CHANNEL_BAR_COLORS[i % CHANNEL_BAR_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </StatSection>
              )
          )}
          <StatSection
            title="Channels heard"
            help="Open and hashtag channels your radio heard in the last 7 days. Packets carry no channel name, so hashtag names are found by trying common words and names mentioned in messages. Private channels are not listed."
          >
            <ChannelsHeardPanel />
          </StatSection>
        </TabsContent>

        <TabsContent value="radio" className={TAB_CLASS}>
          {withStats((stats) => (
            <>
              {stats.noise_floor_24h && (
                <StatSection title="Noise Floor (24h)">
                  {stats.noise_floor_24h.latest_noise_floor_dbm != null && (
                    <div className="mb-2 text-xs text-muted-foreground">
                      Latest reading: {stats.noise_floor_24h.latest_noise_floor_dbm} dBm
                      {stats.noise_floor_24h.latest_timestamp != null &&
                        ` at ${new Date(
                          stats.noise_floor_24h.latest_timestamp * 1000
                        ).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`}
                    </div>
                  )}
                  {stats.noise_floor_24h.samples.length > 1 ? (
                    <NoiseFloorChart samples={stats.noise_floor_24h.samples} />
                  ) : stats.noise_floor_24h.samples.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No noise floor samples collected yet. Samples are collected every minute and
                      retained until server restart.
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Only one sample so far ({stats.noise_floor_24h.samples[0].noise_floor_dbm}{' '}
                      dBm). More data needed for a chart. Samples are collected every minute and
                      retained until server restart.
                    </p>
                  )}
                </StatSection>
              )}
              <StatSection title="Packets">
                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <StatTile value={stats.total_packets} label="Stored" />
                  <StatTile value={stats.decrypted_packets} label="Decrypted" />
                  <StatTile value={stats.undecrypted_packets} label="Undecrypted" />
                </div>
              </StatSection>
              <StatSection
                title="Path Hash Width (24h)"
                help={`How many bytes name each repeater in a packet's path. From ${stats.path_hash_width_24h.total_packets.toLocaleString()} packets stored in the last 24 hours.`}
              >
                {stats.path_hash_width_24h.total_packets > 0 ? (
                  <ResponsiveContainer width="100%" height={120}>
                    <BarChart
                      data={[
                        {
                          name: '1-byte',
                          count: stats.path_hash_width_24h.single_byte,
                          pct: stats.path_hash_width_24h.single_byte_pct,
                        },
                        {
                          name: '2-byte',
                          count: stats.path_hash_width_24h.double_byte,
                          pct: stats.path_hash_width_24h.double_byte_pct,
                        },
                        {
                          name: '3-byte',
                          count: stats.path_hash_width_24h.triple_byte,
                          pct: stats.path_hash_width_24h.triple_byte_pct,
                        },
                      ]}
                      margin={{ top: 4, right: 4, bottom: 0, left: -16 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="hsl(var(--border))"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                        tickLine={false}
                        axisLine={false}
                        allowDecimals={false}
                      />
                      <RechartsTooltip
                        {...TOOLTIP_STYLE}
                        cursor={{ fill: 'hsl(var(--muted))', opacity: 0.5 }}
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        formatter={(value: any, _: any, props: any) => [
                          `${Number(value).toLocaleString()} (${formatPercent(props.payload.pct)})`,
                          'Packets',
                        ]}
                      />
                      <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={40}>
                        <Cell fill="#0ea5e9" />
                        <Cell fill="#10b981" />
                        <Cell fill="#f59e0b" />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No path data in the last 24 hours.
                  </p>
                )}
              </StatSection>
              <RegionScopeStatsPanel stats={stats.region_scope_24h} />
            </>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
