import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { api } from '../api';
import { SettingsRadioAppSection } from '../components/settings/SettingsRadioAppSection';

it('loads tracked telemetry through a settings refresh, and for nodes tracked later', async () => {
  const history = vi.spyOn(api, 'repeaterTelemetryHistory').mockResolvedValue([]);
  vi.spyOn(api, 'getTelemetrySchedule').mockRejectedValue(new Error('unused'));
  const props = {
    appSettings: {
      blocked_keys: [],
      blocked_names: [],
      discovery_blocked_types: [],
      tracked_telemetry_repeaters: [],
      tracked_telemetry_contacts: [],
      telemetry_interval_hours: 8,
      send_gap_seconds: 4,
      room_keepalive_minutes: 0,
    },
    health: null,
    contacts: [],
    onSaveAppSettings: vi.fn(),
  } as unknown as React.ComponentProps<typeof SettingsRadioAppSection>;
  const first = 'bb'.repeat(32);
  const second = 'cc'.repeat(32);
  const view = (keys: string[]) => (
    <SettingsRadioAppSection {...props} trackedTelemetryRepeaters={keys} />
  );
  const { rerender } = render(view([first]));
  await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
  // The refresh on opening brings an equal list in a new array.
  rerender(view([first]));
  expect(history).toHaveBeenCalledTimes(1);
  rerender(view([first, second]));
  await waitFor(() => expect(history).toHaveBeenCalledWith(second));
});
