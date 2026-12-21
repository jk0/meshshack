import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SYNCED_PREFERENCE_KEYS,
  applyRemotePreferences,
  flushPreferences,
  loadSyncedPreferences,
  storeRemove,
  storeSet,
} from '../utils/syncedStorage';

const THEME = 'remoteterm-theme';
const RICH = 'remoteterm-render-rich-payloads';
const DRAFTS = 'remoteterm-drafts';

function reply(body: unknown, ok = true) {
  return Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) });
}

let fetchMock: ReturnType<typeof vi.fn>;

function putBodies(): unknown[] {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => JSON.parse(init.body as string));
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  fetchMock = vi.fn(() => reply({}));
  vi.stubGlobal('fetch', fetchMock);
  await flushPreferences(); // nothing left over from another test
  fetchMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('syncedStorage', () => {
  it('keeps drafts, the open conversation and passwords out of the synced set', () => {
    expect(SYNCED_PREFERENCE_KEYS.has(RICH)).toBe(true);
    expect(SYNCED_PREFERENCE_KEYS.has(DRAFTS)).toBe(false);
    expect(SYNCED_PREFERENCE_KEYS.has('remoteterm-last-viewed-conversation')).toBe(false);
    expect([...SYNCED_PREFERENCE_KEYS].some((k) => k.includes('password'))).toBe(false);
  });

  it('writes locally at once and sends a batch of changes to the server', async () => {
    storeSet(THEME, 'dark');
    storeSet(RICH, 'true');
    storeRemove(RICH);
    storeSet(DRAFTS, '{"a":"hi"}');

    expect(localStorage.getItem(THEME)).toBe('dark');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem(DRAFTS)).toBe('{"a":"hi"}');
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('./api/preferences');
    expect(putBodies()).toEqual([{ [THEME]: 'dark', [RICH]: null }]);
  });

  it('retries a failed save, keeping a newer change made meanwhile', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    storeSet(THEME, 'dark');
    await vi.advanceTimersByTimeAsync(300);

    storeSet(THEME, 'light');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(putBodies()).toEqual([{ [THEME]: 'dark' }, { [THEME]: 'light' }]);
  });

  it('on load, takes the server values, including cleared ones', async () => {
    localStorage.setItem(THEME, 'light');
    localStorage.setItem(RICH, 'true');
    fetchMock.mockImplementationOnce(() => reply({ [THEME]: 'dark', [RICH]: null, other: 'x' }));

    await loadSyncedPreferences();

    expect(localStorage.getItem(THEME)).toBe('dark');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem('other')).toBeNull();
    expect(putBodies()).toEqual([]);
  });

  it('on load, uploads what this browser has and the server has never seen', async () => {
    localStorage.setItem(RICH, 'true');
    localStorage.setItem(DRAFTS, '{}');
    fetchMock.mockImplementationOnce(() => reply({ [THEME]: 'dark' }));

    await loadSyncedPreferences();

    expect(putBodies()).toEqual([{ [RICH]: 'true' }]);
    expect(localStorage.getItem(THEME)).toBe('dark');
  });

  it('on load, goes on with this browser’s copy when the server does not answer', async () => {
    localStorage.setItem(THEME, 'light');
    fetchMock.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    const loading = loadSyncedPreferences(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await loading;

    expect(localStorage.getItem(THEME)).toBe('light');
    expect(putBodies()).toEqual([]);
  });

  it('on load, an error from the server changes nothing', async () => {
    localStorage.setItem(THEME, 'light');
    fetchMock.mockImplementationOnce(() => reply({}, false));

    await loadSyncedPreferences();

    expect(localStorage.getItem(THEME)).toBe('light');
    expect(putBodies()).toEqual([]);
  });

  it('takes changes pushed from another browser, only for synced keys', () => {
    localStorage.setItem(RICH, 'true');

    applyRemotePreferences({ [THEME]: 'dark', [RICH]: null, [DRAFTS]: 'x', bad: 5 });
    applyRemotePreferences(null);

    expect(localStorage.getItem(THEME)).toBe('dark');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem(DRAFTS)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
