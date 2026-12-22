import { afterEach, describe, expect, it, vi } from 'vitest';

import { isPageInView } from '../utils/pageInView';

describe('isPageInView', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['a computer with the window in use', true, true, false, true],
    ['a computer with another window in use', true, false, false, false],
    ['a phone that has not been tapped yet', true, false, true, true],
    ['a phone showing another app', false, true, true, false],
  ])('on %s', (_case, visible, focused, touch, expected) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visible ? 'visible' : 'hidden');
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused);
    vi.stubGlobal('matchMedia', () => ({ matches: touch }));
    expect(isPageInView()).toBe(expected);
  });
});
