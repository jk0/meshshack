import { useCallback, useState } from 'react';

import { usePreferenceSync } from '../utils/livePreferences';
import { storeSet, type SyncedPreferenceKey } from '../utils/syncedStorage';

function read<T>(key: string, fallback: T, valid: (value: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * `useState` for a choice that has to last: saved on the server, so it survives
 * a refresh and is the same on every device. Use it for every checkbox, sort
 * order or picker that is not a one-off. A stored value that `valid` refuses
 * counts as not set.
 */
export function useSavedSetting<T>(
  key: SyncedPreferenceKey,
  fallback: T,
  valid: (value: unknown) => boolean
): [T, (value: T) => void] {
  const [value, setValue] = useState(() => read(key, fallback, valid));
  usePreferenceSync(() => setValue(read(key, fallback, valid)), key);
  const save = useCallback(
    (next: T) => {
      setValue(next);
      storeSet(key, JSON.stringify(next));
    },
    [key]
  );
  return [value, save];
}

const isBoolean = (value: unknown) => typeof value === 'boolean';

export function useSavedFlag(
  key: SyncedPreferenceKey,
  fallback = false
): [boolean, (value: boolean) => void] {
  return useSavedSetting(key, fallback, isBoolean);
}

export interface SortOrder<Field extends string> {
  field: Field;
  dir: 'asc' | 'desc';
}

/** The sort order of a table. `pick` sorts by a column, or turns the order around. */
export function useSavedSort<Field extends string>(
  key: SyncedPreferenceKey,
  fallback: SortOrder<Field>,
  firstDir: Record<Field, 'asc' | 'desc'>
): [SortOrder<Field>, (field: Field) => void] {
  const [sort, setSort] = useSavedSetting(key, fallback, (value) => {
    const order = value as SortOrder<Field> | null;
    return (
      typeof order?.field === 'string' &&
      Object.prototype.hasOwnProperty.call(firstDir, order.field) &&
      (order.dir === 'asc' || order.dir === 'desc')
    );
  });
  const pick = (field: Field) =>
    setSort({
      field,
      dir: field !== sort.field ? firstDir[field] : sort.dir === 'asc' ? 'desc' : 'asc',
    });
  return [sort, pick];
}
