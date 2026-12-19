import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { FavoriteAlertsSetting } from '../components/settings/FavoriteAlertsSetting';

describe('FavoriteAlertsSetting', () => {
  it('saves a new number of hours on Enter, and rejects bad input', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<FavoriteAlertsSetting hours={24} onSave={onSave} />);
    const input = screen.getByLabelText('Alert after');

    await user.clear(input);
    await user.type(input, '48{Enter}');
    expect(onSave).toHaveBeenCalledWith(48);

    onSave.mockClear();
    await user.clear(input);
    await user.type(input, '1.5{Enter}');
    expect(onSave).not.toHaveBeenCalled();
    expect(input).toHaveValue(24);
  });
});
