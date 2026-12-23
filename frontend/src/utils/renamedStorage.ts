/**
 * Before 4.0.0 the app was called RemoteTerm, and this browser's settings,
 * drafts and remembered passwords were stored under that name. Move them to the
 * new one. main.tsx imports this first, before anything reads localStorage.
 */
const OLD_PREFIX = 'remoteterm-';
const NEW_PREFIX = 'meshshack-';

export function moveOldStorageKeys(): void {
  try {
    for (const oldKey of Object.keys(localStorage)) {
      if (!oldKey.startsWith(OLD_PREFIX)) continue;
      const newKey = NEW_PREFIX + oldKey.slice(OLD_PREFIX.length);
      const value = localStorage.getItem(oldKey);
      localStorage.removeItem(oldKey);
      if (value !== null && localStorage.getItem(newKey) === null) {
        localStorage.setItem(newKey, value);
      }
    }
    localStorage.removeItem('meshshack-theme'); // There is one look now.
  } catch {
    // localStorage may be unavailable (private mode, quota)
  }
}

moveOldStorageKeys();
