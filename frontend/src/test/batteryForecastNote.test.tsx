import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { BatteryForecastNote } from '../components/repeater/BatteryForecastNote';
import type { BatteryForecast } from '../types';

vi.mock('../api', () => ({ api: { repeaterBatteryForecast: vi.fn() } }));

const base: BatteryForecast = {
  status: 'steady',
  percent: 40,
  percent_per_day: 0.2,
  days_left: null,
  recharges: false,
  reason: null,
};

describe('BatteryForecastNote', () => {
  it.each([
    [base, 'holding steady.'],
    [
      { ...base, status: 'draining', percent_per_day: -12.5, days_left: 2.9, recharges: true },
      'about 3 days left, losing 12.5% a day. Solar charging is not keeping up.',
    ],
    [
      { ...base, status: 'unknown', reason: 'Needs readings on at least 3 days of the last week' },
      'no forecast. Needs readings on at least 3 days of the last week',
    ],
  ] as [BatteryForecast, string][])('describes %o', async (forecast, text) => {
    vi.mocked(api.repeaterBatteryForecast).mockResolvedValue(forecast);
    render(
      <BatteryForecastNote
        publicKey="ab"
        entries={[{ timestamp: 1, data: { battery_volts: 3.7 } }]}
      />
    );
    expect((await screen.findByText(/Battery forecast/)).parentElement?.textContent).toBe(
      `Battery forecast: ${text}`
    );
  });
});
