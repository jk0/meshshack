import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AlertsSetting } from '../components/settings/AlertsSetting';

const ALL_ON = {
  quiet_companions: true,
  quiet_repeaters: true,
  new_routes: true,
  relaying: true,
  battery: true,
};
const companions = () => screen.getByRole('checkbox', { name: /favorite companion/i });
const repeaters = () => screen.getByRole('checkbox', { name: /favorite repeater/i });

describe('AlertsSetting', () => {
  it('saves a new number of hours on Enter, and rejects bad input', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<AlertsSetting hours={24} onSave={onSave} />);
    const input = screen.getByLabelText('Not heard for');

    await user.clear(input);
    await user.type(input, '48{Enter}');
    expect(onSave).toHaveBeenCalledWith({ favorite_quiet_hours: 48 });

    onSave.mockClear();
    await user.clear(input);
    await user.type(input, '1.5{Enter}');
    expect(onSave).not.toHaveBeenCalled();
    expect(input).toHaveValue(24);
  });

  it('turns one kind off and leaves the others', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<AlertsSetting hours={24} onSave={onSave} />);
    await user.click(companions());
    expect(onSave).toHaveBeenCalledWith({ alert_kinds: { ...ALL_ON, quiet_companions: false } });

    const neither = { ...ALL_ON, quiet_companions: false, quiet_repeaters: false };
    rerender(<AlertsSetting hours={24} kinds={neither} onSave={onSave} />);
    expect(screen.queryByLabelText('Not heard for')).not.toBeInTheDocument();
  });

  it('shows 0 hours, the old way to turn them off, as off, and can turn one back on', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<AlertsSetting hours={0} onSave={onSave} />);
    expect(companions()).not.toBeChecked();
    expect(repeaters()).not.toBeChecked();

    await user.click(repeaters());
    expect(onSave).toHaveBeenCalledWith({
      alert_kinds: { ...ALL_ON, quiet_companions: false },
      favorite_quiet_hours: 24,
    });
  });
});
