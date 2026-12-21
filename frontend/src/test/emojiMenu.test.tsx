import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EMOJI } from '../components/EmojiMenu';
import { MessageInput } from '../components/MessageInput';

vi.mock('../components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function renderInput() {
  render(
    <MessageInput
      onSend={vi.fn().mockResolvedValue(undefined)}
      disabled={false}
      conversationType="channel"
      senderName="Me"
      draftKey="channel-emoji"
      placeholder="Type a message..."
    />
  );
  return screen.getByPlaceholderText('Type a message...') as HTMLTextAreaElement;
}

describe('EmojiMenu', () => {
  beforeEach(() => localStorage.clear());

  it('offers only single, colored emoji of at most 4 bytes', () => {
    const encoder = new TextEncoder();
    for (const [emoji] of EMOJI) {
      expect([...emoji]).toHaveLength(1);
      expect(encoder.encode(emoji).length).toBeLessThanOrEqual(4);
    }
    expect(new Set(EMOJI.map(([emoji]) => emoji)).size).toBe(EMOJI.length);
  });

  it('puts the picked emoji at the cursor and stays open for more', () => {
    const input = renderInput();
    fireEvent.change(input, { target: { value: 'good job' } });
    input.setSelectionRange(4, 4);

    fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'thumbs up' }));
    });

    expect(input.value).toBe('good👍 job');
    expect(screen.getByRole('dialog', { name: 'Emoji' })).toBeTruthy();
  });

  it('lists the ones used lately first, and closes on Escape', () => {
    renderInput();
    fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    fireEvent.click(screen.getByRole('button', { name: 'coffee' }));

    expect(JSON.parse(localStorage.getItem('remoteterm-recent-emoji') ?? '[]')).toEqual([
      '☕',
      '🔥',
    ]);
    expect(screen.getByText('Recent')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'coffee' })).toHaveLength(2);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Emoji' })).toBeNull();
  });

  it('copes with a broken recent list', () => {
    localStorage.setItem('remoteterm-recent-emoji', '{not json');
    renderInput();

    fireEvent.click(screen.getByRole('button', { name: 'Emoji' }));

    expect(screen.queryByText('Recent')).toBeNull();
  });
});
