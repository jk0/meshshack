import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Check } from 'lucide-react';

import { api } from '../api';
import { useReactionsChanged } from '../stores/reactionStore';
import type { MessageReaction } from '../types';
import type { ReactionCount } from '../utils/messageReactions';
import { tallyPoll, type Poll } from '../utils/poll';
import { cn } from '@/lib/utils';

/** A poll message with its votes so far. Choosing an option sends a reaction. */
export function PollCard({
  poll,
  messageId,
  reactionHash,
  voters,
  onVote,
}: {
  poll: Poll;
  messageId: number;
  reactionHash: string;
  /** Who chose what among the loaded messages, as `LinkedReactions.byMessage` has it. */
  voters?: string;
  /** Sends the vote; absent where this radio cannot reply. */
  onVote?: (emoji: string) => Promise<void>;
}) {
  const [reactions, setReactions] = useState<MessageReaction[]>([]);
  const [sending, setSending] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setReactions(await api.getMessageReactions(messageId, reactionHash));
    } catch (err) {
      console.debug('Could not load poll votes', err);
    }
  }, [messageId, reactionHash]);
  useEffect(() => {
    void load();
  }, [load]);
  useReactionsChanged(reactionHash, () => void load());

  const { counts, total, mine } = tallyPoll(poll, reactions);
  const names = useMemo(() => (voters ? (JSON.parse(voters) as ReactionCount[]) : []), [voters]);

  const vote = async (index: number) => {
    if (!onVote || sending !== null || index === mine) return;
    setSending(index);
    try {
      await onVote(poll.options[index].emoji);
      await load();
    } finally {
      setSending(null);
    }
  };

  return (
    <div className="my-1 w-72 max-w-full whitespace-normal rounded-md border border-border bg-background/60 p-2.5">
      <p className="mb-2 flex items-start gap-1.5 font-medium">
        <BarChart3 className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" aria-label="Poll" />
        <span className="min-w-0 break-words">{poll.question}</span>
      </p>
      <ul className="space-y-1">
        {poll.options.map((option, i) => {
          const share = total > 0 ? Math.round((100 * counts[i]) / total) : 0;
          const chosenBy = names.find((entry) => entry.emoji === option.emoji)?.names ?? [];
          return (
            <li key={option.emoji}>
              <button
                type="button"
                disabled={!onVote || sending !== null}
                aria-pressed={mine === i}
                aria-label={`${option.label}: ${counts[i]} ${counts[i] === 1 ? 'vote' : 'votes'}`}
                onClick={() => void vote(i)}
                className={cn(
                  'relative flex w-full items-center gap-2 overflow-hidden rounded border px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  mine === i ? 'border-primary' : 'border-border',
                  onVote && 'enabled:hover:bg-accent',
                  sending === i && 'opacity-60'
                )}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 left-0 bg-primary/15 transition-[width]"
                  style={{ width: `${share}%` }}
                />
                <span className="relative">{option.emoji}</span>
                <span className="relative min-w-0 flex-1 break-words">{option.label}</span>
                {mine === i && <Check className="relative h-3.5 w-3.5 text-primary" aria-hidden />}
                <span className="relative tabular-nums text-muted-foreground">{counts[i]}</span>
              </button>
              {chosenBy.length > 0 && (
                <p className="break-words px-2 pt-0.5 text-[0.6875rem] text-muted-foreground">
                  {chosenBy.join(', ')}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[0.6875rem] text-muted-foreground">
        {total} {total === 1 ? 'vote' : 'votes'} heard. Only each person&apos;s last vote counts.
      </p>
    </div>
  );
}
