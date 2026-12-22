import { describe, expect, it } from 'vitest';

import type { Message } from '../types';
import { linkReactions } from '../utils/messageReactions';
import { meshcoreOneHash, meshcoreOneUntimedHash } from '../utils/meshcoreOneHash';
import { encodeReaction, messageReactionHash } from '../utils/meshcoreOpenPayloads';

let nextId = 1;
const message = (sender: string, body: string, extra: Partial<Message> = {}) =>
  ({
    id: nextId++,
    type: 'CHAN',
    text: `${sender}: ${body}`,
    sender_name: sender,
    sender_timestamp: 1700000000 + nextId,
    outgoing: false,
    ...extra,
  }) as Message;
const react = (sender: string, emoji: string, target: Message, extra: Partial<Message> = {}) =>
  message(sender, encodeReaction(emoji, messageReactionHash(target)!)!, extra);

describe('linkReactions', () => {
  it('puts reactions on the message they answer, one per person', () => {
    const hello = message('Al', 'hello');
    const other = message('Al', 'other');
    const first = react('Bo', '👍', hello);
    const reply = react('Cy', '👍', hello);
    reply.text = reply.text.replace('Cy: ', 'Cy: @[Al] ');
    const { byMessage, targets } = linkReactions(
      [
        hello,
        other,
        first,
        react('Bo', '👍', hello),
        reply,
        react('Me', '🎉', hello, { outgoing: true }),
      ],
      'Me',
      null
    );
    expect(JSON.parse(byMessage.get(hello.id)!)).toEqual([
      { emoji: '👍', names: ['Bo', 'Cy'] },
      { emoji: '🎉', names: ['You'] },
    ]);
    expect(byMessage.has(other.id)).toBe(false);
    expect(targets.get(first.id)).toMatchObject({ id: hello.id, text: 'hello' });
  });

  it('works in a direct chat, and leaves a reaction to an unloaded message alone', () => {
    const dm = message('', '', { type: 'PRIV', text: 'a: b', sender_name: null });
    const back = message('', '', {
      type: 'PRIV',
      text: encodeReaction('👍', messageReactionHash(dm)!)!,
      sender_name: null,
    });
    const lost = react('Al', '👍', message('Al', 'gone'));
    const { byMessage, targets } = linkReactions([dm, back, lost], 'Me', 'Al');
    expect(JSON.parse(byMessage.get(dm.id)!)).toEqual([{ emoji: '👍', names: ['Al'] }]);
    expect(targets.has(lost.id)).toBe(false);
  });

  it('matches the MeshCore One hash, and groups those reactions too', () => {
    expect(meshcoreOneHash('Hello', 1704067200)).toBe('b45pc4ek');
    expect(meshcoreOneHash('hello', 1700000000)).toBe('v1z5wwvs');
    expect(meshcoreOneUntimedHash('hello')).toBe('skqbfac5');

    const hello = message('Al', 'hello', { sender_timestamp: 1700000000 });
    const hash = meshcoreOneHash('hello', 1700000000);
    const early = message('Bo', `👍@[Al]\n${hash.toUpperCase()}`);
    const older = message('Al', 'hello', { sender_timestamp: 1700000000 });
    const newer = message('Al', 'hello', { sender_timestamp: 1700000000 });
    const someoneElse = message('Cy', 'hello', { sender_timestamp: 1700000000 });
    const onAl = message('Di', `🔥@[Al]\n${hash}`);
    const { byMessage, targets } = linkReactions(
      [early, older, hello, someoneElse, onAl, newer],
      'Me',
      null
    );
    // The reaction can arrive before the message, and the newest copy of it wins.
    expect(targets.get(early.id)).toEqual({ id: newer.id, text: 'hello', emoji: '👍' });
    expect(targets.get(onAl.id)?.id).toBe(newer.id);
    expect(JSON.parse(byMessage.get(newer.id)!)).toEqual([
      { emoji: '👍', names: ['Bo'] },
      { emoji: '🔥', names: ['Di'] },
    ]);
    expect(byMessage.has(someoneElse.id)).toBe(false);

    const roomKey = `${'ab'.repeat(4)}${'00'.repeat(28)}`;
    const room = message('Al', '', {
      type: 'PRIV',
      text: 'hello',
      sender_key: roomKey,
      txt_type: 2,
      sender_timestamp: null,
    });
    const roomHash = meshcoreOneUntimedHash('hello');
    const roomReaction = message('Bo', '', {
      type: 'PRIV',
      text: `@[${roomKey.slice(0, 8)}]👍\n${roomHash}`,
      sender_timestamp: 5,
    });
    const dm = message('', '', {
      type: 'PRIV',
      text: 'ping',
      sender_name: null,
      sender_timestamp: 1700000000,
    });
    const dmReaction = message('Bo', '', {
      type: 'PRIV',
      text: `👍\n${meshcoreOneHash('ping', 1700000000)}`,
      sender_timestamp: 6,
    });
    const notTheRoom = message('Cy', '', {
      type: 'PRIV',
      text: `👍\n${roomHash}`,
      sender_timestamp: 7,
    });
    const linked = linkReactions([roomReaction, room, dmReaction, dm, notTheRoom], 'Me', 'Bo');
    expect(linked.targets.get(roomReaction.id)?.id).toBe(room.id);
    expect(linked.targets.get(dmReaction.id)?.id).toBe(dm.id);
    expect(linked.targets.has(notTheRoom.id)).toBe(false);

    // Own room posts are stored like direct messages, without a sender key.
    const mine = message('', '', {
      type: 'PRIV',
      text: 'hello',
      sender_name: null,
      sender_key: null,
      outgoing: true,
      sender_timestamp: 1700000000,
    });
    const onMine = linkReactions([room, mine, roomReaction, notTheRoom], 'Me', 'Bo', roomKey);
    expect(onMine.targets.has(notTheRoom.id)).toBe(false);
    expect(onMine.targets.get(roomReaction.id)?.id).toBe(mine.id);
    const other = linkReactions([mine, roomReaction], 'Me', 'Bo', 'ff'.repeat(32));
    expect(other.targets.size).toBe(0);
  });
});
