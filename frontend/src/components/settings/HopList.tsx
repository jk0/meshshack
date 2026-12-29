import { MapPin } from 'lucide-react';

import { Button } from '../ui/button';

const PERIODS = [
  { days: 7, label: 'Week' },
  { days: 30, label: 'Month' },
  { days: 0, label: 'All' },
] as const;

export const isPeriod = (value: unknown) => PERIODS.some((period) => period.days === value);

/** Week, month or everything stored (0). */
export function PeriodButtons({
  label,
  days,
  onChange,
}: {
  label: string;
  days: number;
  onChange: (days: number) => void;
}) {
  return (
    <div className="mb-2 flex gap-1" role="group" aria-label={label}>
      {PERIODS.map((period) => (
        <Button
          key={period.days}
          type="button"
          size="sm"
          variant={days === period.days ? 'secondary' : 'ghost'}
          aria-pressed={days === period.days}
          onClick={() => onChange(period.days)}
        >
          {period.label}
        </Button>
      ))}
    </div>
  );
}

/** One node and the hops it came over, with its route a tap away. */
export function HopRow({
  hops,
  name,
  details,
  onMap,
}: {
  hops: number;
  name: string;
  details: (string | null)[];
  onMap: () => void;
}) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <div className="w-10 flex-shrink-0 text-center">
        <div className="text-lg font-bold leading-none tabular-nums">{hops}</div>
        <div className="text-[0.625rem] text-muted-foreground">{hops === 1 ? 'hop' : 'hops'}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{name}</div>
        <div className="text-xs text-muted-foreground">{details.filter(Boolean).join(' · ')}</div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="flex-shrink-0 text-muted-foreground"
        title="Map route"
        aria-label={`Map route from ${name}`}
        onClick={onMap}
      >
        <MapPin className="h-4 w-4" aria-hidden="true" />
      </Button>
    </li>
  );
}
