import { describe, expect, it } from 'vitest';

import { formatQuote } from '../components/MessageList';
import { messageLinkUrl, parseHashMessageId } from '../utils/messageLink';

describe('message links', () => {
  it('round-trips a message id through the URL hash', () => {
    const url = messageLinkUrl(42, {
      origin: 'https://mesh.example',
      pathname: '/',
      search: '',
    } as Location);
    expect(url).toBe('https://mesh.example/#message/42');
    expect(parseHashMessageId(new URL(url).hash)).toBe(42);
  });

  it('ignores other hashes', () => {
    expect(parseHashMessageId('#channel/ABC')).toBeNull();
    expect(parseHashMessageId('#message/abc')).toBeNull();
    expect(parseHashMessageId('#message/0')).toBeNull();
    expect(parseHashMessageId('')).toBeNull();
  });
});

describe('formatQuote', () => {
  it('mentions the sender in channels, not in DMs or for your own message', () => {
    expect(formatQuote('short one', 'Al', true)).toBe('@[Al] «short one» ');
    expect(formatQuote('short one', 'Al', false)).toBe('«short one» ');
    expect(formatQuote('short one', null, true)).toBe('«short one» ');
  });

  it('does not re-mention people the quoted message mentioned', () => {
    expect(formatQuote('@[Bo] 7 hops', 'Al', true)).toBe('@[Al] «@Bo 7 hops» ');
  });

  it('flattens whitespace and trims long text', () => {
    expect(formatQuote('a\n  b', null, false)).toBe('«a b» ');
    expect(formatQuote('x'.repeat(40), null, false)).toBe(`«${'x'.repeat(28)}…» `);
  });
});
