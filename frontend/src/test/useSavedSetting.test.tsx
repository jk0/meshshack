import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSavedFlag, useSavedSetting, useSavedSort } from '../hooks/useSavedSetting';
import { applyLivePreferences } from '../utils/livePreferences';
import { flushPreferences } from '../utils/syncedStorage';

const OLDER = 'remoteterm-channels-heard-older';
const DAYS = 'remoteterm-mesh-report-days';
const SORT = 'remoteterm-bulk-delete-sort';
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  await flushPreferences();
  vi.unstubAllGlobals();
});

describe('useSavedSetting', () => {
  it('survives a reload, also when switched off, and goes to the server', async () => {
    const first = renderHook(() => useSavedFlag(OLDER, true));
    expect(first.result.current[0]).toBe(true);
    act(() => first.result.current[1](false));
    expect(first.result.current[0]).toBe(false);
    first.unmount();
    expect(renderHook(() => useSavedFlag(OLDER, true)).result.current[0]).toBe(false);

    await flushPreferences();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ [OLDER]: 'false' });
  });

  it('takes a change from another device, and ignores what is not valid', () => {
    const days = renderHook(() => useSavedSetting(DAYS, 7, (value) => value === 1 || value === 7));
    act(() => applyLivePreferences({ [DAYS]: '1' }));
    expect(days.result.current[0]).toBe(1);
    act(() => applyLivePreferences({ [DAYS]: '99' }));
    expect(days.result.current[0]).toBe(7);
    act(() => applyLivePreferences({ [DAYS]: '{broken' }));
    expect(days.result.current[0]).toBe(7);
  });

  it('keeps a sort order, and turns it around when picked again', async () => {
    const use = () =>
      useSavedSort<'seen' | 'name'>(
        SORT,
        { field: 'seen', dir: 'desc' },
        { seen: 'desc', name: 'asc' }
      );
    const { result } = renderHook(use);
    act(() => result.current[1]('name'));
    expect(result.current[0]).toEqual({ field: 'name', dir: 'asc' });
    act(() => result.current[1]('name'));
    expect(renderHook(use).result.current[0]).toEqual({ field: 'name', dir: 'desc' });
    await flushPreferences(); // a change still being sent wins over another device's
    act(() => applyLivePreferences({ [SORT]: '{"field":"gone","dir":"asc"}' }));
    expect(result.current[0]).toEqual({ field: 'seen', dir: 'desc' });
  });
});
