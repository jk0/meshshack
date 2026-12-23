import { beforeEach, describe, expect, it } from 'vitest';

import {
  dmDeliveryFor,
  resetDmDeliveryState,
  setDmDelivery,
  syncDmRetries,
  useDmDelivery,
  type DmRetries,
} from '../stores/dmDeliveryStore';
import type { Message } from '../types';
import { renderHook } from '@testing-library/react';

const liveState = (id: number) => renderHook(() => useDmDelivery(id)).result.current;

describe('syncDmRetries', () => {
  beforeEach(() => resetDmDeliveryState());

  it('fails a retry that ended while disconnected and updates one still running', async () => {
    setDmDelivery(7, { state: 'retrying', attempt: 2, maxAttempts: 3 });
    setDmDelivery(8, { state: 'retrying', attempt: 2, maxAttempts: 3 });
    await syncDmRetries(async () => ({ max_attempts: 3, retries: { '8': 3 } }));
    expect(liveState(7)?.state).toBe('failed');
    expect(liveState(8)).toEqual({ state: 'retrying', attempt: 3, maxAttempts: 3 });
  });

  it('keeps a retry that started during the request', async () => {
    let answer: (value: DmRetries) => void = () => {};
    const sync = syncDmRetries(() => new Promise((resolve) => (answer = resolve)));
    setDmDelivery(7, { state: 'retrying', attempt: 2, maxAttempts: 3 });
    answer({ max_attempts: 3, retries: {} });
    await sync;
    expect(liveState(7)?.state).toBe('retrying');
  });

  it('does not call an old DM failed when the request fails', async () => {
    await syncDmRetries(async () => {
      throw new Error('offline');
    });
    const old = { id: 9, type: 'PRIV', outgoing: true, acked: 0, received_at: 0 } as Message;
    expect(dmDeliveryFor(old, null, 1_700_000_000)).toBeNull();
  });
});
