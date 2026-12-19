import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QuickReplyMenu } from '../components/QuickReplyMenu';

describe('QuickReplyMenu', () => {
  it('is hidden with no saved replies', () => {
    const { container } = render(<QuickReplyMenu replies={[]} onPick={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers saved replies and closes after a pick or Escape', () => {
    const onPick = vi.fn();
    render(<QuickReplyMenu replies={['Copy, thanks!', 'Checking in']} onPick={onPick} />);

    fireEvent.click(screen.getByRole('button', { name: 'Quick replies' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Checking in' }));
    expect(onPick).toHaveBeenCalledWith('Checking in');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quick replies' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
