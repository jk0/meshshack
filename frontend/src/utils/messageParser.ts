import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM } from '../types';
import type { Contact, Message } from '../types';

/**
 * Parse sender from channel message text.
 * Channel messages have format "sender: message".
 */
const HASHTAG_CHANNEL_REFERENCE_PATTERN = /(^|\s)(#[a-z0-9]+(?:-[a-z0-9]+)*)(?=$|[\s.,;:])/g;

export function parseSenderFromText(text: string): { sender: string | null; content: string } {
  const colonIndex = text.indexOf(': ');
  if (colonIndex > 0 && colonIndex < 50) {
    const potentialSender = text.substring(0, colonIndex);
    // Check for colon in potential sender (would indicate it's not a simple name)
    if (!potentialSender.includes(':')) {
      return {
        sender: potentialSender,
        content: text.substring(colonIndex + 2),
      };
    }
  }
  return { sender: null, content: text };
}

export interface HashtagChannelReference {
  label: string;
  start: number;
  end: number;
}

export function findLinkedChannelReferences(text: string): HashtagChannelReference[] {
  const references: HashtagChannelReference[] = [];
  let match: RegExpExecArray | null;

  HASHTAG_CHANNEL_REFERENCE_PATTERN.lastIndex = 0;
  while ((match = HASHTAG_CHANNEL_REFERENCE_PATTERN.exec(text)) !== null) {
    const prefix = match[1];
    const label = match[2];
    const start = match.index + prefix.length;
    references.push({
      label,
      start,
      end: start + label.length,
    });
  }

  return references;
}

/**
 * Format a Unix timestamp to a time string.
 * Shows date for messages not from today.
 */
// Built once: toLocale*String with options builds a new formatter per call,
// which was most of a message row's render cost.
const TIME_FORMAT = new Intl.DateTimeFormat([], {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' });

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const time = TIME_FORMAT.format(date);
  if (date.toDateString() === new Date().toDateString()) {
    return time;
  }
  // Show short date for older messages
  return `${SHORT_DATE_FORMAT.format(date)} ${time}`;
}

/** Twitter-style age of a Unix timestamp: "now", "5m", "3h", "2d", then "Mar 4". */
export function formatShortAgo(timestamp: number, nowMs: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor(nowMs / 1000 - timestamp));
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d`;
  return SHORT_DATE_FORMAT.format(new Date(timestamp * 1000));
}

/**
 * Check if a message mentions the user: @[name], or any watch word (case-insensitive
 * substring, the same match the backend uses for unread mention flags).
 */
export function messageContainsMention(
  text: string,
  name: string | null,
  watchWords: readonly string[] = []
): boolean {
  const lowered = text.toLowerCase();
  if (name && lowered.includes(`@[${name.toLowerCase()}]`)) return true;
  return watchWords.some((raw) => {
    // {name} is the radio's name; such a word waits until the name is known.
    if (raw.includes('{name}') && !name) return false;
    const word = raw
      .split('{name}')
      .join(name ?? '')
      .trim();
    return word.length > 0 && lowered.includes(word.toLowerCase());
  });
}

/**
 * The text without its "Sender: " label, so a mention test never matches the
 * sender's own name (channel messages carry "Sender: text"). Same as the server.
 */
export function messageBody(msg: Pick<Message, 'text' | 'sender_name'>): string {
  const sender = msg.sender_name;
  if (sender && msg.text.startsWith(`${sender}: `)) return msg.text.slice(sender.length + 2);
  return msg.text;
}

/**
 * Whether a message notifies under "Notify me of mentions and DMs": a mention
 * in any channel or room, or any direct message from a person. Repeaters and
 * outgoing messages never do. Mirrors the server's Web Push rule.
 */
export function isMentionOrDirectMessage(
  ...args: Parameters<typeof notifiableMessageKind>
): boolean {
  return notifiableMessageKind(...args) !== null;
}

/** 'dm': a direct message from a person. 'mention': it mentions this radio or has a watch word. */
export function notifiableMessageKind(
  msg: Pick<Message, 'type' | 'conversation_key' | 'outgoing' | 'text' | 'sender_name'>,
  contacts: readonly Pick<Contact, 'public_key' | 'type'>[],
  name: string | null,
  watchWords: readonly string[] = []
): 'dm' | 'mention' | null {
  if (msg.outgoing) return null;
  if (msg.type === 'PRIV') {
    const key = msg.conversation_key.toLowerCase();
    const contact = contacts.find((c) => c.public_key.toLowerCase() === key);
    if (contact?.type === CONTACT_TYPE_REPEATER) return null;
    if (contact?.type !== CONTACT_TYPE_ROOM) return 'dm';
  }
  return messageContainsMention(messageBody(msg), name, watchWords) ? 'mention' : null;
}
