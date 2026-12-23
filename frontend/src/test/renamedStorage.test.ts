import { beforeEach, describe, expect, it } from 'vitest';
import { moveOldStorageKeys } from '../utils/renamedStorage';

describe('moveOldStorageKeys', () => {
  beforeEach(() => localStorage.clear());

  it('moves what was stored under the old name, and nothing else', () => {
    localStorage.setItem('remoteterm-sortOrder', 'alpha');
    localStorage.setItem('remoteterm-server-password:room:aa', 'secret');
    localStorage.setItem('other-app', 'x');

    moveOldStorageKeys();

    expect({ ...localStorage }).toEqual({
      'meshshack-sortOrder': 'alpha',
      'meshshack-server-password:room:aa': 'secret',
      'other-app': 'x',
    });
  });

  it('keeps a newer value already stored under the new name', () => {
    localStorage.setItem('remoteterm-sortOrder', 'alpha');
    localStorage.setItem('meshshack-sortOrder', 'recent');

    moveOldStorageKeys();

    expect({ ...localStorage }).toEqual({ 'meshshack-sortOrder': 'recent' });
  });

  it('forgets the color theme, which is no longer a setting', () => {
    localStorage.setItem('remoteterm-theme', 'light');
    localStorage.setItem('meshshack-theme', 'cyberpunk');

    moveOldStorageKeys();

    expect({ ...localStorage }).toEqual({});
  });
});
