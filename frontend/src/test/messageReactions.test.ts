import { describe, expect, it } from 'vitest';

import type { Message } from '../types';
import { encodeReaction, messageReactionHash } from '../utils/meshcoreOpenPayloads';
import { linkReactions } from '../utils/messageReactions';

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
    expect(targets.get(first.id)).toEqual({ id: hello.id, text: 'hello' });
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
});
