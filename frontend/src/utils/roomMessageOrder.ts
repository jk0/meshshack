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
