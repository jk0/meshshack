import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useShortList } from '../components/settings/StatPieces';

function List({ count }: { count: number }) {
  const [shown, more] = useShortList(Array.from({ length: count }, (_, i) => `row ${i}`));
  return (
    <>
      {shown.map((row) => (
        <p key={row}>{row}</p>
      ))}
      {more}
    </>
  );
}

describe('useShortList', () => {
  it('starts with five and shows the rest when asked', () => {
    render(<List count={7} />);
    expect(screen.getAllByText(/^row/)).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(screen.getAllByText(/^row/)).toHaveLength(7);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByText(/^row/)).toHaveLength(5);
  });

  it('has no button for a list that fits', () => {
    render(<List count={5} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
