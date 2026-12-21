import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { ComposerMenu } from '../components/ComposerMenu';
import { PollCard } from '../components/PollCard';
import { noteReaction } from '../stores/reactionStore';
import { buildPollText, parsePoll, tallyPoll } from '../utils/poll';

vi.mock('../api', () => ({ api: { getMessageReactions: vi.fn() } }));
const getReactions = vi.mocked(api.getMessageReactions);

const POLL = parsePoll('📊 Lunch?\n👍 Tacos\n❤️ Pizza')!;

describe('polls', () => {
  beforeEach(() => vi.clearAllMocks());

  it('round-trip through message text', () => {
    expect(buildPollText('Lunch? ', ['Tacos', ' Pizza'])).toBe('📊 Lunch?\n👍 Tacos\n❤️ Pizza');
    expect(POLL).toEqual({
      question: 'Lunch?',
      options: [
        { emoji: '👍', label: 'Tacos' },
        { emoji: '❤️', label: 'Pizza' },
      ],
    });
    for (const text of ['📊 Lunch?', '📊 Lunch?\n👍 Tacos', '📊 A?\nx\ny', 'Hi\n👍 a\n❤️ b']) {
      expect(parsePoll(text)).toBeNull();
    }
  });

  it('count each person once, by their last vote', () => {
    const tally = tallyPoll(POLL, [
      { voter: 'n:Al', outgoing: false, index: 0 },
      { voter: 'me', outgoing: true, index: 0 },
      { voter: 'n:Al', outgoing: false, index: 1 },
      { voter: 'n:Bo', outgoing: false, index: 5 }, // not an option
      { voter: 'n:Cy', outgoing: false, index: 1 },
    ]);
    expect(tally).toEqual({ counts: [1, 2], total: 3, mine: 0 });
  });

  it('show votes, send one, and refresh when another arrives', async () => {
    getReactions.mockResolvedValue([{ voter: 'n:Al', outgoing: false, index: 1 }]);
    const onVote = vi.fn().mockResolvedValue(undefined);
    render(<PollCard poll={POLL} messageId={7} reactionHash="0a1b" onVote={onVote} />);

    expect(await screen.findByRole('button', { name: 'Pizza: 1 vote' })).toBeInTheDocument();
    expect(getReactions).toHaveBeenCalledWith(7, '0a1b');

    fireEvent.click(screen.getByRole('button', { name: 'Tacos: 0 votes' }));
    await waitFor(() => expect(getReactions).toHaveBeenCalledTimes(2));
    expect(onVote).toHaveBeenCalledWith('👍');

    getReactions.mockResolvedValue([
      { voter: 'n:Al', outgoing: false, index: 1 },
      { voter: 'n:Bo', outgoing: false, index: 1 },
    ]);
    act(() => noteReaction('Bo: r:ffff:01'));
    expect(getReactions).toHaveBeenCalledTimes(2);
    act(() => noteReaction('Bo: r:0a1b:01'));
    expect(await screen.findByRole('button', { name: 'Pizza: 2 votes' })).toBeInTheDocument();

    act(() => noteReaction('Cy: @[Al]❤️\nb45pc4ek'));
    await waitFor(() => expect(getReactions).toHaveBeenCalledTimes(4));
  });

  it('are written from the + menu and held to one message', () => {
    const onSendPoll = vi.fn();
    render(
      <ComposerMenu maxBytes={40} onAttach={vi.fn()} onInsert={vi.fn()} onSendPoll={onSendPoll} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'New poll' }));

    const send = screen.getByRole('button', { name: 'Send poll' });
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Lunch?' } });
    fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: 'Tacos' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'Pizza'.repeat(9) } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Option 2'), { target: { value: 'Pizza' } });
    fireEvent.click(send);
    expect(onSendPoll).toHaveBeenCalledWith('📊 Lunch?\n👍 Tacos\n❤️ Pizza');
  });
});
