import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuietHoursSetting } from '../components/settings/QuietHoursSetting';
import type { QuietHours } from '../types';
import { isQuiet, quietHoursHold } from '../utils/quietHours';

const night: QuietHours = {
  enabled: true,
  start: '22:00',
  end: '07:00',
  timezone: 'America/New_York',
  allow_dms: true,
  allow_favorites: true,
  allow_mentions: true,
};
const at3am = new Date('2026-12-21T08:00:00Z');
const at5pm = new Date('2026-12-21T22:00:00Z');

describe('quiet hours', () => {
  it('uses the schedule time zone and runs past midnight', () => {
    expect(isQuiet(night, at3am)).toBe(true);
    expect(isQuiet(night, at5pm)).toBe(false);
    expect(isQuiet({ ...night, enabled: false }, at3am)).toBe(false);
    expect(isQuiet(undefined, at3am)).toBe(false);
  });

  it('lets through only the chosen exceptions', () => {
    const contacts = [{ public_key: 'aa'.repeat(32), name: 'Bea', favorite: true }];
    const chan = (sender_name: string) => ({
      type: 'CHAN' as const,
      conversation_key: 'CH',
      sender_key: null,
      sender_name,
    });
    expect(quietHoursHold(night, chan('Al'), contacts, null, at3am)).toBe(true);
    expect(quietHoursHold(night, chan('Al'), contacts, null, at5pm)).toBe(false);
    expect(quietHoursHold(night, chan('Al'), contacts, 'mention', at3am)).toBe(false);
    expect(quietHoursHold(night, chan('Al'), contacts, 'dm', at3am)).toBe(false);
    expect(quietHoursHold(night, chan('Bea'), contacts, null, at3am)).toBe(false);

    const none = { ...night, allow_dms: false, allow_favorites: false, allow_mentions: false };
    expect(quietHoursHold(none, chan('Bea'), contacts, 'mention', at3am)).toBe(true);
    expect(quietHoursHold(none, chan('Al'), contacts, 'dm', at3am)).toBe(true);
  });

  it('is off until turned on, and saves this browser time zone', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<QuietHoursSetting onSave={onSave} />);
    expect(screen.queryByLabelText('From')).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Hold notifications overnight' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0]).toMatchObject({
      enabled: true,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });

    const from = screen.getByLabelText('From');
    fireEvent.change(from, { target: { value: '23:30' } });
    fireEvent.blur(from);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toMatchObject({ enabled: true, start: '23:30' });
  });
});
