import { describe, expect, it } from 'vitest';

import { lppChartUnit } from '../components/repeater/repeaterPaneShared';

describe('lppChartUnit', () => {
  it('charts current in one unit, below and above one amp', () => {
    expect(lppChartUnit('current', 0.5, 'metric')).toEqual({ unit: 'mA', value: 500 });
    expect(lppChartUnit('current', 1.5, 'metric')).toEqual({ unit: 'mA', value: 1500 });
  });

  it('follows the temperature preference', () => {
    expect(lppChartUnit('temperature', 20, 'imperial')).toEqual({ unit: '°F', value: 68 });
  });
});
