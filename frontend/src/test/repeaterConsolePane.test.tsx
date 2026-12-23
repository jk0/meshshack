import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ConsolePane } from '../components/repeater/RepeaterConsolePane';

const pane = (loading: boolean) => (
  <ConsolePane history={[]} loading={loading} onSend={vi.fn().mockResolvedValue(undefined)} />
);

describe('ConsolePane focus', () => {
  it('leaves focus alone when another button ran the command', () => {
    const { rerender } = render(pane(false));
    rerender(pane(true));
    rerender(pane(false));
    expect(screen.getByLabelText('Console command')).not.toHaveFocus();
  });

  it('goes back to the input after a command typed there', async () => {
    const { rerender } = render(pane(false));
    const input = screen.getByLabelText('Console command');
    fireEvent.change(input, { target: { value: 'ver' } });
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
    });
    rerender(pane(true));
    rerender(pane(false));
    expect(input).toHaveFocus();
  });
});
