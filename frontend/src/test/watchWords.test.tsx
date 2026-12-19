import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { WatchWordsEditor } from '../components/settings/WatchWordsEditor';
import { messageContainsMention } from '../utils/messageParser';

describe('messageContainsMention', () => {
  it('matches @[name] and watch words, ignoring case', () => {
    expect(messageContainsMention('hi @[me]', 'Me')).toBe(true);
    expect(messageContainsMention('hi Me', 'Me')).toBe(false);
    expect(messageContainsMention('NET CHECK at 8', 'Me', ['net check'])).toBe(true);
    expect(messageContainsMention('nothing', 'Me', ['net check'])).toBe(false);
    expect(messageContainsMention('net check', null, ['net check'])).toBe(true);
  });
});

describe('WatchWordsEditor', () => {
  it('adds a trimmed word, skips duplicates, and removes words', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<WatchWordsEditor words={['wx']} onSave={onSave} />);

    await user.type(screen.getByLabelText('New watch word'), '  net   check {Enter}');
    expect(onSave).toHaveBeenLastCalledWith(['wx', 'net check']);

    rerender(<WatchWordsEditor words={['wx', 'net check']} onSave={onSave} />);
    onSave.mockClear();
    await user.type(screen.getByLabelText('New watch word'), 'NET CHECK{Enter}');
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => screen.getByRole('button', { name: 'Remove wx' }).click());
    expect(onSave).toHaveBeenLastCalledWith(['net check']);
  });
});
