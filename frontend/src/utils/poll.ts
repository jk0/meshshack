import type { MessageReaction } from '../types';
import { QUICK_EMOJIS, REACTION_EMOJIS } from './meshcoreOpenPayloads';

/**
 * A poll is an ordinary message, so it reads fine in any client:
 *
 *   📊 Where should we meet?
 *   👍 The park
 *   ❤️ The library
 *
 * A vote is a MeshCore Open reaction with the option's emoji. A later vote by
 * the same person replaces the earlier one.
 */
const POLL_MARK = '📊';

export const MAX_POLL_OPTIONS = QUICK_EMOJIS.length;

export interface PollOption {
  emoji: string;
  label: string;
}

export interface Poll {
  question: string;
  options: PollOption[];
}

export function buildPollText(question: string, options: string[]): string {
  const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
  return [
    `${POLL_MARK} ${oneLine(question)}`,
    ...options.map((label, i) => `${QUICK_EMOJIS[i]} ${oneLine(label)}`),
  ].join('\n');
}

export function parsePoll(text: string): Poll | null {
  const [first, ...rest] = text.trim().split('\n');
  if (!first.startsWith(`${POLL_MARK} `)) return null;
  const question = first.slice(POLL_MARK.length).trim();
  const options: PollOption[] = [];
  for (const line of rest) {
    const at = line.indexOf(' ');
    const emoji = line.slice(0, at);
    const label = line.slice(at + 1).trim();
    if (at < 1 || !label || !REACTION_EMOJIS.includes(emoji)) return null;
    if (options.some((option) => option.emoji === emoji)) return null;
    options.push({ emoji, label });
  }
  return question && options.length >= 2 ? { question, options } : null;
}

/** The option a reaction votes for, or -1. Some apps send ❤️ without its variation mark. */
export function pollOptionIndex(poll: Poll, emoji: string): number {
  const plain = (value: string) => value.replace(/\uFE0F/g, '');
  return poll.options.findIndex((option) => plain(option.emoji) === plain(emoji));
}

export interface PollTally {
  /** Votes per option, in option order. */
  counts: number[];
  total: number;
  /** Which option this radio voted for, or null. */
  mine: number | null;
}

/** `reactions` are oldest first; reactions with other emoji are not votes. */
export function tallyPoll(poll: Poll, reactions: MessageReaction[]): PollTally {
  const votes = new Map<string, number>();
  let mine: number | null = null;
  for (const reaction of reactions) {
    const emoji = REACTION_EMOJIS[reaction.index];
    const choice = poll.options.findIndex((option) => option.emoji === emoji);
    if (choice < 0) continue;
    votes.set(reaction.voter, choice);
    if (reaction.outgoing) mine = choice;
  }
  const counts = poll.options.map(() => 0);
  for (const choice of votes.values()) counts[choice] += 1;
  return { counts, total: votes.size, mine };
}
