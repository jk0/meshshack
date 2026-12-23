import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SYNCED_PREFERENCE_KEYS,
  applyRemotePreferences,
  flushPreferences,
  loadSyncedPreferences,
  storeRemove,
  storeSet,
} from '../utils/syncedStorage';

const ORDER = 'meshshack-sortOrder';
const RICH = 'meshshack-render-rich-payloads';
const DRAFTS = 'meshshack-drafts';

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
    expect(SYNCED_PREFERENCE_KEYS.has('meshshack-last-viewed-conversation')).toBe(false);
    expect([...SYNCED_PREFERENCE_KEYS].some((k) => k.includes('password'))).toBe(false);
  });

  it('writes locally at once and sends a batch of changes to the server', async () => {
    storeSet(ORDER, 'alpha');
    storeSet(RICH, 'true');
    storeRemove(RICH);
    storeSet(DRAFTS, '{"a":"hi"}');

    expect(localStorage.getItem(ORDER)).toBe('alpha');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem(DRAFTS)).toBe('{"a":"hi"}');
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(300);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('./api/preferences');
    expect(putBodies()).toEqual([{ [ORDER]: 'alpha', [RICH]: null }]);
  });

  it('retries a failed save, keeping a newer change made meanwhile', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    storeSet(ORDER, 'alpha');
    await vi.advanceTimersByTimeAsync(300);

    storeSet(ORDER, 'recent');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(putBodies()).toEqual([{ [ORDER]: 'alpha' }, { [ORDER]: 'recent' }]);
  });

  it('does not send an old value again when a newer one was saved meanwhile', async () => {
    let failFirst: (err: Error) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => (failFirst = reject)));
    storeSet(ORDER, 'alpha');
    await vi.advanceTimersByTimeAsync(300);
    storeSet(ORDER, 'recent');
    await vi.advanceTimersByTimeAsync(300); // saved while the first is still under way

    failFirst(new Error('timed out'));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(putBodies()).toEqual([{ [ORDER]: 'alpha' }, { [ORDER]: 'recent' }]);
  });

  it('on load, takes the server values, including cleared ones', async () => {
    localStorage.setItem(ORDER, 'recent');
    localStorage.setItem(RICH, 'true');
    fetchMock.mockImplementationOnce(() => reply({ [ORDER]: 'alpha', [RICH]: null, other: 'x' }));

    await loadSyncedPreferences();

    expect(localStorage.getItem(ORDER)).toBe('alpha');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem('other')).toBeNull();
    expect(putBodies()).toEqual([]);
  });

  it('on load, uploads what this browser has and the server has never seen', async () => {
    localStorage.setItem(RICH, 'true');
    localStorage.setItem(DRAFTS, '{}');
    fetchMock.mockImplementationOnce(() => reply({ [ORDER]: 'alpha' }));

    await loadSyncedPreferences();

    expect(putBodies()).toEqual([{ [RICH]: 'true' }]);
    expect(localStorage.getItem(ORDER)).toBe('alpha');
  });

  it('on load, goes on with this browser’s copy when the server does not answer', async () => {
    localStorage.setItem(ORDER, 'recent');
    fetchMock.mockImplementationOnce(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    const loading = loadSyncedPreferences(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await loading;

    expect(localStorage.getItem(ORDER)).toBe('recent');
    expect(putBodies()).toEqual([]);
  });

  it('on load, an error from the server changes nothing', async () => {
    localStorage.setItem(ORDER, 'recent');
    fetchMock.mockImplementationOnce(() => reply({}, false));

    await loadSyncedPreferences();

    expect(localStorage.getItem(ORDER)).toBe('recent');
    expect(putBodies()).toEqual([]);
  });

  it('takes changes pushed from another browser, only for synced keys', () => {
    localStorage.setItem(RICH, 'true');

    applyRemotePreferences({ [ORDER]: 'alpha', [RICH]: null, [DRAFTS]: 'x', bad: 5 });
    applyRemotePreferences(null);

    expect(localStorage.getItem(ORDER)).toBe('alpha');
    expect(localStorage.getItem(RICH)).toBeNull();
    expect(localStorage.getItem(DRAFTS)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
