import { beforeEach, describe, expect, it } from 'vitest';
import { moveOldStorageKeys } from '../utils/renamedStorage';

describe('moveOldStorageKeys', () => {
  beforeEach(() => localStorage.clear());

  it('moves what was stored under the old name, and nothing else', () => {
    localStorage.setItem('remoteterm-theme', 'light');
    localStorage.setItem('remoteterm-server-password:room:aa', 'secret');
    localStorage.setItem('other-app', 'x');

    moveOldStorageKeys();

    expect({ ...localStorage }).toEqual({
      'meshshack-theme': 'light',
      'meshshack-server-password:room:aa': 'secret',
      'other-app': 'x',
    });
  });

  it('keeps a newer value already stored under the new name', () => {
    localStorage.setItem('remoteterm-theme', 'light');
    localStorage.setItem('meshshack-theme', 'original');

    moveOldStorageKeys();

    expect({ ...localStorage }).toEqual({ 'meshshack-theme': 'original' });
  });
});
