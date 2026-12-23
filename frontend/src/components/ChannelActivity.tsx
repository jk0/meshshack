import { useEffect, useState } from 'react';

import { api } from '../api';
import type { ChannelActivityResponse } from '../types';

const DAYS = 30;

function hourLabel(hour: number): string {
  return new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: 'numeric' });
}

/** When a channel is busy, by your local hour, and who posts most: last 30 days. */
export function ChannelActivity({ channelKey }: { channelKey: string }) {
  const [data, setData] = useState<ChannelActivityResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    api.getChannelActivity(channelKey, DAYS).then(
      (result) => !cancelled && setData(result),
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [channelKey]);

  if (!data || data.total === 0) return null;

  const peak = Math.max(...data.by_hour, 1);
  const busiest = data.by_hour.indexOf(Math.max(...data.by_hour));
  const width = 288;
  const height = 56;
  const barWidth = width / 24 - 2;

  return (
    <>
      <div className="px-5 py-3 border-b border-border">
        <h3 className="text-[0.625rem] font-mono uppercase tracking-wider text-muted-foreground font-medium mb-1.5">
          Busiest Hours ({DAYS}d)
        </h3>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-14 w-full"
          role="img"
          aria-label={`Messages by hour of day; busiest around ${hourLabel(busiest)}`}
        >
          {data.by_hour.map((count, hour) => {
            const barHeight = Math.max(1, (count / peak) * (height - 2));
            return (
              <rect
                key={hour}
                x={hour * (barWidth + 2)}
                y={height - barHeight}
                width={barWidth}
                height={barHeight}
                rx={1}
                className={hour === busiest ? 'fill-primary' : 'fill-primary/50'}
              >
                <title>{`${hourLabel(hour)}: ${count} message${count === 1 ? '' : 's'}`}</title>
              </rect>
            );
          })}
        </svg>
        <div className="mt-0.5 flex justify-between text-[0.625rem] text-muted-foreground">
          <span>{hourLabel(0)}</span>
          <span>{hourLabel(12)}</span>
          <span>{hourLabel(23)}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Busiest around {hourLabel(busiest)} your time. Posting then reaches the most people
          listening.
        </p>
      </div>
      {data.top_senders.length > 0 && (
        <div className="px-5 py-3 border-b border-border">
          <h3 className="text-[0.625rem] font-mono uppercase tracking-wider text-muted-foreground font-medium mb-1.5">
            Most Active ({DAYS}d)
          </h3>
          <div className="space-y-1">
            {data.top_senders.map((sender) => (
              <div
                key={sender.is_you ? 'you' : sender.name}
                className="flex justify-between items-center text-sm"
              >
                <span className="truncate">{sender.is_you ? 'You' : sender.name}</span>
                <span className="text-xs text-muted-foreground flex-shrink-0 ml-2">
                  {sender.count.toLocaleString()} msg{sender.count !== 1 ? 's' : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
