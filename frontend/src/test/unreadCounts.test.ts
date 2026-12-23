/**
 * Tests for the messageContainsMention utility function.
 *
 * The unread counting and lookup logic (shouldIncrementUnread, getUnreadCount)
 * is tested through component-level and integration tests rather than
 * re-implementing the logic locally. See appFavorites.test.tsx, sidebar.test.tsx,
 * and integration.test.ts for those paths.
 */

import { describe, it, expect } from 'vitest';
import { isMentionOrDirectMessage, messageContainsMention } from '../utils/messageParser';

describe('messageContainsMention', () => {
  it('returns true when text contains mention of the name', () => {
    expect(messageContainsMention('Hey @[Alice] check this out', 'Alice')).toBe(true);
  });

  it('returns false when text does not contain the mention', () => {
    expect(messageContainsMention('Hey Alice check this out', 'Alice')).toBe(false);
  });

  it('returns false when name is null', () => {
    expect(messageContainsMention('Hey @[Alice] check this out', null)).toBe(false);
  });

  it('returns false when text is empty', () => {
    expect(messageContainsMention('', 'Alice')).toBe(false);
  });

  it('matches case insensitively', () => {
    expect(messageContainsMention('Hey @[ALICE] check this out', 'alice')).toBe(true);
    expect(messageContainsMention('Hey @[alice] check this out', 'ALICE')).toBe(true);
  });

  it('handles emojis in names', () => {
    expect(messageContainsMention('Hey @[FlightlessDt🥝] nice!', 'FlightlessDt🥝')).toBe(true);
    expect(messageContainsMention('Hey @[🎉Party🎉]', '🎉Party🎉')).toBe(true);
  });

  it('handles special regex characters in names', () => {
    expect(messageContainsMention('Hey @[Test.User] hello', 'Test.User')).toBe(true);
    expect(messageContainsMention('Hey @[User+1] hello', 'User+1')).toBe(true);
    expect(messageContainsMention('Hey @[User*Star] hello', 'User*Star')).toBe(true);
    expect(messageContainsMention('Hey @[What?] hello', 'What?')).toBe(true);
  });

  it('does not match partial names', () => {
    expect(messageContainsMention('Hey @[Alice] check this', 'Ali')).toBe(false);
  });

  it('handles mention at start of text', () => {
    expect(messageContainsMention('@[Bob] hello there', 'Bob')).toBe(true);
  });

  it('handles mention at end of text', () => {
    expect(messageContainsMention('hello @[Bob]', 'Bob')).toBe(true);
  });

  it('handles multiple mentions - matches if user is mentioned', () => {
    expect(messageContainsMention('@[Alice] and @[Bob] should see this', 'Alice')).toBe(true);
    expect(messageContainsMention('@[Alice] and @[Bob] should see this', 'Bob')).toBe(true);
    expect(messageContainsMention('@[Alice] and @[Bob] should see this', 'Charlie')).toBe(false);
  });
});

describe('messageContainsMention {name} watch words', () => {
  it('replaces {name} with the radio name', () => {
    const words = ['{name}', '{name} Mobile'];
    expect(messageContainsMention('Al: N0CALL around?', 'N0CALL', words)).toBe(true);
    expect(messageContainsMention('Al: heard n0call mobile', 'N0CALL', ['{name} Mobile'])).toBe(
      true
    );
    expect(messageContainsMention('Al: hello', 'N0CALL', words)).toBe(false);
  });

  it('skips {name} words while the name is unknown', () => {
    expect(messageContainsMention('Al: my Mobile', null, ['{name} Mobile'])).toBe(false);
  });
});

describe('isMentionOrDirectMessage', () => {
  const person = { public_key: 'aa'.repeat(32), type: 1 };
  const repeater = { public_key: 'bb'.repeat(32), type: 2 };
  const room = { public_key: 'cc'.repeat(32), type: 3 };
  const contacts = [person, repeater, room];
  const msg = (type: 'CHAN' | 'PRIV', key: string, text: string, outgoing = false) => ({
    type,
    conversation_key: key,
    text,
    outgoing,
    sender_name: text.includes(': ') ? text.split(': ')[0] : null,
  });

  it('counts every DM from a person, but not repeaters or my own messages', () => {
    expect(isMentionOrDirectMessage(msg('PRIV', person.public_key, 'hi'), contacts, 'Me')).toBe(
      true
    );
    expect(isMentionOrDirectMessage(msg('PRIV', 'dd'.repeat(32), 'hi'), contacts, 'Me')).toBe(true);
    expect(isMentionOrDirectMessage(msg('PRIV', repeater.public_key, 'hi'), contacts, 'Me')).toBe(
      false
    );
    expect(
      isMentionOrDirectMessage(msg('PRIV', person.public_key, 'hi', true), contacts, 'Me')
    ).toBe(false);
  });

  it('ignores the sender label when matching', () => {
    expect(
      isMentionOrDirectMessage(msg('CHAN', 'AB', 'Me Mobile: testing'), contacts, 'Me', ['{name}'])
    ).toBe(false);
    expect(
      isMentionOrDirectMessage(msg('CHAN', 'AB', 'Me Mobile: Me here'), contacts, 'Me', ['{name}'])
    ).toBe(true);
  });

  it('counts mentions only in channels and rooms', () => {
    expect(isMentionOrDirectMessage(msg('CHAN', 'AB', 'Al: hi'), contacts, 'Me')).toBe(false);
    expect(isMentionOrDirectMessage(msg('CHAN', 'AB', 'Al: @[Me] hi'), contacts, 'Me')).toBe(true);
    expect(isMentionOrDirectMessage(msg('PRIV', room.public_key, 'Al: hi'), contacts, 'Me')).toBe(
      false
    );
    expect(
      isMentionOrDirectMessage(msg('PRIV', room.public_key, 'Al: Me Mobile?'), contacts, 'Me', [
        '{name}',
      ])
    ).toBe(true);
  });
});
