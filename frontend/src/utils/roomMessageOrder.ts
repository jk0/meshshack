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
 *
 * `messages` is display order, oldest first. Stored posts keep a fast stamp
 * forever, so the two newest incoming posts decide whether the clock is still
 * fast. Once both were stamped near when they arrived, older posts in the
 * sample are history from before the clock was set.
 */
export function roomClockFastBySeconds(messages: readonly Message[]): number | null {
  const diffs: number[] = [];
  for (let i = messages.length - 1; i >= 0 && diffs.length < CLOCK_SAMPLE; i--) {
    const msg = messages[i];
    if (msg.outgoing || msg.sender_timestamp == null) continue;
    diffs.push(msg.sender_timestamp - msg.received_at);
  }
  const newest = diffs.slice(0, CLOCK_MIN_AGREEING);
  if (
    newest.length === CLOCK_MIN_AGREEING &&
    newest.every((diff) => diff < FAST_CLOCK_MIN_SECONDS)
  ) {
    return null;
  }
  const ahead = diffs.filter((diff) => diff >= FAST_CLOCK_MIN_SECONDS);
  if (ahead.length < CLOCK_MIN_AGREEING) return null;
  ahead.sort((a, b) => a - b);
  return ahead[Math.floor(ahead.length / 2)];
}
