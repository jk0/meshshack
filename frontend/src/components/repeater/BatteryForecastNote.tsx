import { useEffect, useState } from 'react';

import { api } from '../../api';
import type { BatteryForecast, TelemetryHistoryEntry } from '../../types';

function describe(forecast: BatteryForecast): string {
  const perDay = Math.abs(forecast.percent_per_day ?? 0);
  switch (forecast.status) {
    case 'draining': {
      const days = forecast.days_left ?? 0;
      const whole = Math.round(days);
      const left = days < 1 ? 'less than a day' : `about ${whole} day${whole === 1 ? '' : 's'}`;
      return `${left} left, losing ${perDay}% a day.${
        forecast.recharges ? ' Solar charging is not keeping up.' : ''
      }`;
    }
    case 'charging':
      return `charging, gaining ${perDay}% a day.`;
    case 'steady':
      return forecast.recharges ? 'holding steady; charging keeps up.' : 'holding steady.';
    default:
      return `no forecast. ${forecast.reason ?? ''}`.trim();
  }
}

/** One line on where the repeater's battery is heading. */
export function BatteryForecastNote({
  publicKey,
  entries,
}: {
  publicKey: string;
  entries: TelemetryHistoryEntry[];
}) {
  const [result, setResult] = useState<{ key: string; forecast: BatteryForecast } | null>(null);
  const samples = entries.length;

  useEffect(() => {
    if (samples === 0) return;
    let cancelled = false;
    api
      .repeaterBatteryForecast(publicKey)
      .then((forecast) => {
        if (!cancelled) setResult({ key: publicKey, forecast });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [publicKey, samples]);

  if (samples === 0 || result?.key !== publicKey) return null;
  const { forecast } = result;
  const low = forecast.days_left != null && forecast.days_left <= 3;
  return (
    <p className={`mb-3 text-sm ${low ? 'text-warning' : 'text-muted-foreground'}`}>
      <span className="font-medium text-foreground">Battery forecast:</span> {describe(forecast)}
    </p>
  );
}
