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
 * After a reload the retry notices are gone. An older unacknowledged DM that
 * the backend is not still retrying (see `syncDmRetries`) was not delivered.
 */
export const DM_UNDELIVERED_AFTER_SECONDS = 120;

/** `GET /api/messages/dm-retries`: DMs still being retried, id -> attempt. */
export interface DmRetries {
  max_attempts: number;
  retries: Record<string, number>;
}

const deliveries = new Map<number, DmDelivery>();
const listeners = new Set<() => void>();
// DMs the backend reported as still being retried, and whether it has answered
// yet since the page loaded. Until it has, an old DM can't be called failed.
let retriesInFlight = new Set<number>();
let retriesKnown = false;

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Asks the backend which DMs it is still retrying. Run on every WebSocket
 * connect: retry notices sent while the page was away were missed.
 */
export async function syncDmRetries(fetchRetries: () => Promise<DmRetries>): Promise<void> {
  const before = new Map(deliveries);
  try {
    const { retries, max_attempts: maxAttempts } = await fetchRetries();
    retriesInFlight = new Set(Object.keys(retries).map(Number));
    for (const [id, attempt] of Object.entries(retries)) {
      const messageId = Number(id);
      if (attempt > 1 && deliveries.get(messageId) === before.get(messageId)) {
        deliveries.set(messageId, { state: 'retrying', attempt, maxAttempts });
      }
    }
    // Retries that ended while disconnected: the notice was missed. One that
    // changed during the request is newer than the answer and stays.
    for (const [messageId, delivery] of before) {
      if (
        delivery.state === 'retrying' &&
        !retriesInFlight.has(messageId) &&
        deliveries.get(messageId) === delivery
      ) {
        deliveries.set(messageId, { state: 'failed', attempt: maxAttempts, maxAttempts });
      }
    }
    retriesKnown = true;
  } catch {
    // Not known: calling a DM failed now could offer to send it twice.
    retriesInFlight = new Set();
    retriesKnown = false;
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Drop delivery state. The module lives for the page, so tests reset it. */
export function resetDmDeliveryState(): void {
  deliveries.clear();
  retriesInFlight = new Set();
  retriesKnown = false;
  notify();
}

export function setDmDelivery(messageId: number, delivery: DmDelivery | null): void {
  if (delivery) deliveries.set(messageId, delivery);
  else deliveries.delete(messageId);
  if (delivery?.state === 'failed' || delivery === null) retriesInFlight.delete(messageId);
  notify();
}

export function useDmDelivery(messageId: number): DmDelivery | null {
  // undefined until the retry list has been fetched, then null. Those are
  // different snapshots, so a row re-renders when the fetch answers even if
  // this message was not in it. Otherwise an old DM never becomes "Not delivered".
  return (
    useSyncExternalStore(subscribe, () => {
      const live = deliveries.get(messageId);
      if (live) return live;
      return retriesKnown ? null : undefined;
    }) ?? null
  );
}

/** Delivery state for an outgoing DM, or null when there is nothing to say. */
export function dmDeliveryFor(
  msg: Message,
  live: DmDelivery | null,
  nowSeconds: number
): DmDelivery | null {
  if (!msg.outgoing || msg.type !== 'PRIV' || msg.pending || msg.acked > 0) return null;
  if (live) return live;
  if (!retriesKnown || retriesInFlight.has(msg.id)) return null;
  if (nowSeconds - msg.received_at >= DM_UNDELIVERED_AFTER_SECONDS) {
    return { state: 'failed', attempt: 0, maxAttempts: 0 };
  }
  return null;
}
