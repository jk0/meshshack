import type { Message } from '../types';

/**
 * The time a room-server message is ordered and labelled by.
 *
 * Rooms replay stored history as a burst that arrives all at once, so the room's
 * own timestamp (`sender_timestamp`) is what puts those posts in order. But a
 * room's clock can run fast (rooms have no battery-backed clock), stamping a
 * post *after* we received it. Taken at face value, that sorts our reply above
 * the post it answers. A post can't have been written after it arrived, so the
 * room's timestamp is capped at our receive time.
 */
export function roomMessageTime(msg: Message): number {
  const sent = msg.sender_timestamp ?? msg.received_at;
  return Math.min(sent, msg.received_at);
}

export function compareRoomMessages(a: Message, b: Message): number {
  const diff = roomMessageTime(a) - roomMessageTime(b);
  return diff !== 0 ? diff : a.id - b.id;
}

/** Room messages in display order (see `roomMessageTime`). */
export function sortRoomMessages(messages: Message[]): Message[] {
  return [...messages].sort(compareRoomMessages);
}

/** A room post stamped this far after we received it means the room's clock is fast. */
const FAST_CLOCK_MIN_SECONDS = 30;
/** How many recent posts to look at, and how many must agree. */
const CLOCK_SAMPLE = 20;
const CLOCK_MIN_AGREEING = 2;

/**
 * How many seconds fast a room server's clock runs, judged from its recent
 * posts, or null when it looks fine.
 *
 * Only a fast clock can be told apart reliably: a post stamped after it
 * arrived can't be explained by anything else. A slow-looking stamp is
 * normal, because rooms replay stored posts at login with their old times.
 */
export function roomClockFastBySeconds(messages: readonly Message[]): number | null {
  const ahead: number[] = [];
  let sampled = 0;
  for (let i = messages.length - 1; i >= 0 && sampled < CLOCK_SAMPLE; i--) {
    const msg = messages[i];
    if (msg.outgoing || msg.sender_timestamp == null) continue;
    sampled++;
    const diff = msg.sender_timestamp - msg.received_at;
    if (diff >= FAST_CLOCK_MIN_SECONDS) ahead.push(diff);
  }
  if (ahead.length < CLOCK_MIN_AGREEING) return null;
  ahead.sort((a, b) => a - b);
  return ahead[Math.floor(ahead.length / 2)];
}
