import type { Message } from '../types';
import { meshcoreOneHash, meshcoreOneUntimedHash } from './meshcoreOneHash';
import { messageBody, parseSenderFromText } from './messageParser';
import { parsePoll, pollOptionIndex } from './poll';
import {
  messageReactionHash,
  parseMeshCoreOneReaction,
  parseReaction,
  splitReplyMention,
  type ParsedReaction,
} from './meshcoreOpenPayloads';

export interface ReactionCount {
  emoji: string;
  /** Who sent it; "You" for this radio. */
  names: string[];
}

export interface LinkedReactions {
  /** Message id -> its reactions as JSON, so a row re-renders only when they change. */
  byMessage: Map<number, string>;
  /** Reaction message id -> its emoji, and the message it answers. */
  targets: Map<number, { id: number; text: string; emoji: string }>;
  /** Reaction messages that are votes: the poll shows them, so the chat need not. */
  votes: Set<number>;
}

const NONE: LinkedReactions = { byMessage: new Map(), targets: new Map(), votes: new Set() };

function messageContent(message: Message): string {
  return message.type === 'CHAN' ? parseSenderFromText(message.text).content : message.text;
}

function readReaction(content: string): ParsedReaction | null {
  return (
    parseReaction(content) ??
    parseReaction(splitReplyMention(content)?.body ?? '') ??
    parseMeshCoreOneReaction(content) ??
    parseMeshCoreOneReaction(splitReplyMention(content)?.body ?? '')
  );
}

/** MeshCore Open hashes are 4 hex chars. MeshCore One hashes are 8 Crockford chars. */
function isOpenReaction(reaction: ParsedReaction): boolean {
  return reaction.targetHash.length === 4;
}

function channelParts(message: Message): { body: string; sender: string } {
  if (message.sender_name) return { body: messageBody(message), sender: message.sender_name };
  const parsed = parseSenderFromText(message.text);
  return { body: parsed.content, sender: parsed.sender ?? '' };
}

/**
 * What a MeshCore One reaction would hash this message as.
 * A channel hash is the body (after "Name: ") plus the sender timestamp.
 * A room post has no sender clock. A direct message hashes its text.
 */
function oneIdentities(message: Message): { hash: string; key: string }[] {
  if (message.txt_type === 2) {
    const sender = (message.sender_key ?? '').toLowerCase();
    return sender ? [{ hash: meshcoreOneUntimedHash(message.text), key: `room:${sender}` }] : [];
  }
  const found: { hash: string; key: string }[] = [];
  if (message.type === 'PRIV' && message.outgoing) {
    // Could be a post in a room: own posts are stored like direct messages.
    found.push({ hash: meshcoreOneUntimedHash(message.text), key: 'own' });
  }
  if (message.sender_timestamp == null) return found;
  if (message.type === 'CHAN') {
    const { body, sender } = channelParts(message);
    found.push({ hash: meshcoreOneHash(body, message.sender_timestamp), key: `chan:${sender}` });
  } else {
    found.push({ hash: meshcoreOneHash(message.text, message.sender_timestamp), key: 'dm' });
  }
  return found;
}

function oneSenderMatches(
  reaction: ParsedReaction,
  message: Message,
  key: string,
  radioKey: string | undefined
): boolean {
  const wanted = reaction.targetSender;
  if (message.type === 'CHAN') {
    return !!wanted && wanted === channelParts(message).sender;
  }
  // A direct-message reaction carries no sender, and does not attach to a room post.
  if (key === 'dm') return !wanted;
  const sender = key === 'own' ? radioKey : message.sender_key;
  if (!wanted || !sender) return false;
  const prefix = wanted.toLowerCase();
  const full = sender.toLowerCase();
  return full.startsWith(prefix) || prefix.startsWith(full);
}

/**
 * Match reactions to the messages they answer, among the messages loaded
 * (oldest first).
 *
 * MeshCore Open's hash is 16 bits, so the latest earlier match wins, and a
 * reaction to a message that is not loaded matches nothing.
 *
 * MeshCore One's hash is the message text. The same hash and sender keep the
 * newest stored copy, including when the reaction was stored first.
 */
export function linkReactions(
  messages: Message[],
  radioName: string | undefined,
  otherName: string | null,
  radioKey?: string
): LinkedReactions {
  const reactions = messages.map((message) => readReaction(messageContent(message)));
  if (!reactions.some(Boolean)) return NONE;

  const oneByHash = new Map<string, Map<string, Message>>();
  if (reactions.some((reaction) => reaction && !isOpenReaction(reaction))) {
    messages.forEach((message, i) => {
      if (reactions[i]) return;
      for (const identity of oneIdentities(message)) {
        const copies = oneByHash.get(identity.hash) ?? new Map<string, Message>();
        const current = copies.get(identity.key);
        if (!current || message.id >= current.id) copies.set(identity.key, message);
        oneByHash.set(identity.hash, copies);
      }
    });
  }

  const byHash = new Map<string, Message>();
  const counts = new Map<number, ReactionCount[]>();
  const targets: LinkedReactions['targets'] = new Map();
  const votes = new Set<number>();
  messages.forEach((message, i) => {
    const reaction = reactions[i];
    if (!reaction) {
      const hash = messageReactionHash(message, radioName);
      if (hash) byHash.set(hash, message);
      return;
    }
    let target: Message | undefined;
    if (isOpenReaction(reaction)) {
      target = byHash.get(reaction.targetHash);
    } else {
      const copies = oneByHash.get(reaction.targetHash);
      if (copies) {
        for (const [key, candidate] of copies) {
          if (!oneSenderMatches(reaction, candidate, key, radioKey)) continue;
          if (!target || candidate.id >= target.id) target = candidate;
        }
      }
    }
    if (!target) return;
    targets.set(message.id, { id: target.id, text: messageContent(target), emoji: reaction.emoji });
    const list = counts.get(target.id) ?? [];
    counts.set(target.id, list);
    const name = message.outgoing ? 'You' : message.sender_name || otherName || 'Someone';
    let emoji = reaction.emoji;
    const poll = parsePoll(messageContent(target));
    const choice = poll ? pollOptionIndex(poll, emoji) : -1;
    if (poll && choice >= 0) {
      votes.add(message.id);
      emoji = poll.options[choice].emoji;
      // Only the last vote counts.
      for (const entry of list) {
        if (pollOptionIndex(poll, entry.emoji) >= 0) {
          entry.names = entry.names.filter((voter) => voter !== name);
        }
      }
    }
    let count = list.find((entry) => entry.emoji === emoji);
    if (!count) list.push((count = { emoji, names: [] }));
    // Sent twice, or heard twice, it is still one person.
    if (!count.names.includes(name)) count.names.push(name);
  });
  return {
    byMessage: new Map([...counts].map(([id, list]) => [id, JSON.stringify(list)])),
    targets,
    votes,
  };
}
