import type { Message } from '../types';
import {
  messageReactionHash,
  parseReaction,
  splitReplyMention,
  type ParsedReaction,
} from './meshcoreOpenPayloads';
import { parseSenderFromText } from './messageParser';

export interface ReactionCount {
  emoji: string;
  /** Who sent it; "You" for this radio. */
  names: string[];
}

export interface LinkedReactions {
  /** Message id -> its reactions as JSON, so a row re-renders only when they change. */
  byMessage: Map<number, string>;
  /** Reaction message id -> the message it answers. */
  targets: Map<number, { id: number; text: string }>;
}

const NONE: LinkedReactions = { byMessage: new Map(), targets: new Map() };

function messageContent(message: Message): string {
  return message.type === 'CHAN' ? parseSenderFromText(message.text).content : message.text;
}

function readReaction(content: string): ParsedReaction | null {
  return parseReaction(content) ?? parseReaction(splitReplyMention(content)?.body ?? '');
}

/**
 * Match MeshCore Open reactions to the messages they answer, among the messages
 * loaded (oldest first). The hash is short, so the latest earlier match wins.
 * A reaction to a message that is not loaded matches nothing.
 */
export function linkReactions(
  messages: Message[],
  radioName: string | undefined,
  otherName: string | null
): LinkedReactions {
  const reactions = messages.map((message) => readReaction(messageContent(message)));
  if (!reactions.some(Boolean)) return NONE;

  const byHash = new Map<string, Message>();
  const counts = new Map<number, ReactionCount[]>();
  const targets: LinkedReactions['targets'] = new Map();
  messages.forEach((message, i) => {
    const reaction = reactions[i];
    if (!reaction) {
      const hash = messageReactionHash(message, radioName);
      if (hash) byHash.set(hash, message);
      return;
    }
    const target = byHash.get(reaction.targetHash);
    if (!target) return;
    targets.set(message.id, { id: target.id, text: messageContent(target) });
    const list = counts.get(target.id) ?? [];
    counts.set(target.id, list);
    let count = list.find((entry) => entry.emoji === reaction.emoji);
    if (!count) list.push((count = { emoji: reaction.emoji, names: [] }));
    const name = message.outgoing ? 'You' : message.sender_name || otherName || 'Someone';
    // Sent twice, or heard twice, it is still one person.
    if (!count.names.includes(name)) count.names.push(name);
  });
  return {
    byMessage: new Map([...counts].map(([id, list]) => [id, JSON.stringify(list)])),
    targets,
  };
}
