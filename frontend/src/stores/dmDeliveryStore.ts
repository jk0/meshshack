import { useSyncExternalStore } from 'react';

import type { Message } from '../types';

/**
 * Where an unacknowledged DM stands: the backend retries it up to
 * `max_attempts` times and says so over the WebSocket (`dm_delivery`).
 * Kept out of message state so a retry notice re-renders only its own row.
 */
export interface DmDelivery {
  state: 'retrying' | 'failed';
  attempt: number;
  maxAttempts: number;
}

/**
 * After a reload the retry notices are gone. Retries finish well within this,
 * so an older unacknowledged DM was not delivered.
 */
export const DM_UNDELIVERED_AFTER_SECONDS = 120;

const deliveries = new Map<number, DmDelivery>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setDmDelivery(messageId: number, delivery: DmDelivery | null): void {
  if (delivery) deliveries.set(messageId, delivery);
  else deliveries.delete(messageId);
  for (const listener of listeners) listener();
}

export function useDmDelivery(messageId: number): DmDelivery | null {
  return useSyncExternalStore(subscribe, () => deliveries.get(messageId) ?? null);
}

/** Delivery state for an outgoing DM, or null when there is nothing to say. */
export function dmDeliveryFor(
  msg: Message,
  live: DmDelivery | null,
  nowSeconds: number
): DmDelivery | null {
  if (!msg.outgoing || msg.type !== 'PRIV' || msg.pending || msg.acked > 0) return null;
  if (live) return live;
  if (nowSeconds - msg.received_at >= DM_UNDELIVERED_AFTER_SECONDS) {
    return { state: 'failed', attempt: 0, maxAttempts: 0 };
  }
  return null;
}
