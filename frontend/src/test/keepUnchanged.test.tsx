import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAppSettings } from '../hooks/useAppSettings';
import { keepUnchanged } from '../utils/keepUnchanged';

const getSettings = vi.fn();
vi.mock('../api', () => ({
  api: {
    getSettings: () => getSettings(),
    updateSettings: vi.fn().mockResolvedValue({}),
  },
}));

describe('keepUnchanged', () => {
  it('returns the same object when nothing changed', () => {
    const prev = { a: 1, list: ['x'], nested: { b: 2 } };
    expect(keepUnchanged(prev, { a: 1, list: ['x'], nested: { b: 2 } })).toBe(prev);
    expect(keepUnchanged(null, prev)).toBe(prev);
  });

  it('keeps the unchanged parts of a changed one', () => {
    const prev = { a: 1, list: ['x'] };
    const merged = keepUnchanged(prev, { a: 2, list: ['x'] });
    expect(merged).toEqual({ a: 2, list: ['x'] });
    expect(merged.list).toBe(prev.list);
  });

  it('notices a value that went away', () => {
    const prev: { a: number; b?: number } = { a: 1, b: 2 };
    expect(keepUnchanged(prev, { a: 1 })).toEqual({ a: 1 });
  });
});

describe('useAppSettings', () => {
  beforeEach(() => getSettings.mockReset());

  it('keeps the settings that a save did not touch', async () => {
    getSettings.mockResolvedValueOnce({ send_gap_seconds: 4, known_regions: ['nl-gr'] });
    getSettings.mockResolvedValue({ send_gap_seconds: 6, known_regions: ['nl-gr'] });
    const { result } = renderHook(() => useAppSettings());
    if (!result.current.appSettings) await act(() => result.current.fetchAppSettings());
    await waitFor(() => expect(result.current.appSettings).not.toBeNull());
    const regions = result.current.appSettings!.known_regions;
    await act(() => result.current.handleSaveAppSettings({ send_gap_seconds: 6 }));
    expect(result.current.appSettings!.send_gap_seconds).toBe(6);
    expect(result.current.appSettings!.known_regions).toBe(regions);
  });
});
