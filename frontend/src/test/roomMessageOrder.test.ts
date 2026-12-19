import { describe, expect, it } from 'vitest';

import type { Message } from '../types';
import {
  compareRoomMessages,
  roomClockFastBySeconds,
  roomMessageTime,
  sortRoomMessages,
} from '../utils/roomMessageOrder';

const T = (hms: string) => {
  const [h, m, s] = hms.split(':').map(Number);
  return 1_766_000_000 + h * 3600 + m * 60 + s;
};

function msg(id: number, sent: string | null, received: string, outgoing = false): Message {
  return {
    id,
    type: 'PRIV',
    conversation_key: 'ab'.repeat(32),
    text: `m${id}`,
    sender_timestamp: sent === null ? null : T(sent),
    received_at: T(received),
    outgoing,
  } as Message;
}

describe('room message ordering (#30)', () => {
  it('keeps a reply below the post it answers when the room clock runs fast', () => {
    // Real timestamps from a room whose clock was ~80 s fast.
    const postA = msg(10808, '12:58:13', '12:56:54');
    const replyA = msg(10809, '12:57:34', '12:57:34', true);
    const postB = msg(10812, '12:59:52', '12:58:35');
    const replyB = msg(10813, '13:00:11', '13:00:11', true);

    const sorted = [replyB, postB, replyA, postA].sort(compareRoomMessages);

    expect(sorted.map((m) => m.id)).toEqual([10808, 10809, 10812, 10813]);
  });

  it('still orders a replayed history burst by when each post was written', () => {
    // A replay after login: everything arrives within a second, written hours apart.
    const older = msg(2, '08:13:00', '11:57:00');
    const oldest = msg(1, '07:00:00', '11:57:01');
    const newest = msg(3, '11:43:00', '11:56:59');

    const sorted = [older, newest, oldest].sort(compareRoomMessages);

    expect(sorted.map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('labels a post with the time it is ordered by', () => {
    expect(roomMessageTime(msg(1, '12:58:13', '12:56:54'))).toBe(T('12:56:54'));
    expect(roomMessageTime(msg(2, '08:13:00', '11:57:00'))).toBe(T('08:13:00'));
    expect(roomMessageTime(msg(3, null, '09:00:00'))).toBe(T('09:00:00'));
  });

  it('breaks ties by id', () => {
    const a = msg(5, '10:00:00', '10:00:00');
    const b = msg(4, '10:00:00', '10:00:00');

    expect([a, b].sort(compareRoomMessages).map((m) => m.id)).toEqual([4, 5]);
  });
});

describe('roomClockFastBySeconds', () => {
  const post = (id: number, sent: number, received: number, outgoing = false): Message =>
    ({
      id,
      type: 'PRIV',
      conversation_key: 'room',
      text: 'x',
      sender_timestamp: sent,
      received_at: received,
      paths: null,
      txt_type: 0,
      signature: null,
      sender_key: null,
      outgoing,
      acked: 0,
      sender_name: 'Hill',
    }) as Message;

  it('reports a room stamping posts after they arrived', () => {
    expect(
      roomClockFastBySeconds([post(1, 1080, 1000), post(2, 2081, 2000), post(3, 3079, 3000)])
    ).toBe(80);
  });

  it('ignores replayed history (old stamps) and normal delivery delay', () => {
    expect(
      roomClockFastBySeconds([post(1, 100, 5000), post(2, 4990, 5000), post(3, 6000, 6002)])
    ).toBeNull();
  });

  it('needs more than one fast post, and ignores our own', () => {
    expect(roomClockFastBySeconds([post(1, 1080, 1000)])).toBeNull();
    expect(roomClockFastBySeconds([post(1, 1080, 1000), post(2, 2090, 2000, true)])).toBeNull();
  });

  it('clears once the two newest posts were stamped on time', () => {
    const old = Array.from({ length: 18 }, (_, i) =>
      post(i + 1, 1000 + i * 100 + 77, 1000 + i * 100)
    );
    const fixed = [post(19, 5000, 4998), post(20, 5102, 5100)];

    expect(roomClockFastBySeconds([...old, ...fixed])).toBeNull();
  });

  it('stays up after a single on-time post', () => {
    expect(
      roomClockFastBySeconds([post(1, 1080, 1000), post(2, 2080, 2000), post(3, 3002, 3000)])
    ).toBe(80);
  });
});

const roomMsg = (id: number, sender_timestamp: number | null, received_at: number) =>
  ({ id, sender_timestamp, received_at }) as Message;
const ids = (messages: Message[]) => sortRoomMessages(messages).map((m) => m.id);

describe('sortRoomMessages', () => {
  it('keeps replies below the posts they answer when the room clock is fast', () => {
    // Post A, our reply, post B, our reply; the room runs about 80s ahead.
    expect(
      ids([roomMsg(4, 211, 211), roomMsg(3, 192, 115), roomMsg(2, 54, 54), roomMsg(1, 93, 14)])
    ).toEqual([1, 2, 3, 4]);
  });

  it('puts a replay burst in its original order', () => {
    expect(ids([roomMsg(1, 300, 1000), roomMsg(2, 100, 1001), roomMsg(3, 200, 1002)])).toEqual([
      2, 3, 1,
    ]);
  });

  it('falls back to received_at, then id', () => {
    expect(ids([roomMsg(3, null, 50), roomMsg(2, null, 50), roomMsg(1, 60, 60)])).toEqual([
      2, 3, 1,
    ]);
  });
});
