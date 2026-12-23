import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageInput } from '../components/MessageInput';
import { toast } from '../components/ui/sonner';
import { loadDraft, saveDraft } from '../utils/drafts';

function input(draftKey: string, onSend = vi.fn().mockResolvedValue(undefined)) {
  return (
    <MessageInput onSend={onSend} disabled={false} conversationType="channel" draftKey={draftKey} />
  );
}

describe('message drafts', () => {
  beforeEach(() => localStorage.clear());

  it('keeps unsent text per conversation, across switches and remounts', async () => {
    const user = userEvent.setup();
    const { rerender, unmount } = render(input('channel-A'));
    await user.type(screen.getByRole('textbox'), 'half a thought');

    rerender(input('channel-B'));
    expect(screen.getByRole('textbox')).toHaveValue('');
    await user.type(screen.getByRole('textbox'), 'other');

    rerender(input('channel-A'));
    expect(screen.getByRole('textbox')).toHaveValue('half a thought');
    unmount();

    render(input('channel-B'));
    expect(screen.getByRole('textbox')).toHaveValue('other');
  });

  it('clears the draft when the message is sent', async () => {
    const user = userEvent.setup();
    render(input('channel-A'));
    await user.type(screen.getByRole('textbox'), 'hello{Enter}');
    await act(async () => {});
    expect(loadDraft('channel-A')).toBe('');
  });

  it('keeps a failed send as the draft of the conversation it came from', async () => {
    const user = userEvent.setup();
    let fail: (err: Error) => void = () => {};
    const onSend = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    const { rerender } = render(input('channel-A', onSend));
    await user.type(screen.getByRole('textbox'), 'lost?{Enter}');

    rerender(input('channel-B', onSend));
    await act(async () => fail(new Error('radio gone')));

    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(loadDraft('channel-A')).toBe('lost?');
  });

  it('offers the text of a failed send when the next message is being typed', async () => {
    const showError = vi.spyOn(toast, 'error').mockReturnValue(1);
    const user = userEvent.setup();
    let fail: (err: Error) => void = () => {};
    const onSend = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    render(input('channel-A', onSend));
    await user.type(screen.getByRole('textbox'), 'first{Enter}second');

    await act(async () => fail(new Error('radio gone')));
    expect(screen.getByRole('textbox')).toHaveValue('second');

    const options = showError.mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    act(() => options.action.onClick());
    expect(screen.getByRole('textbox')).toHaveValue('first second');
    showError.mockRestore();
  });

  it('drops blank drafts', () => {
    saveDraft('channel-A', 'x');
    saveDraft('channel-A', '   ');
    expect(localStorage.getItem('meshshack-drafts')).toBeNull();
  });
});
