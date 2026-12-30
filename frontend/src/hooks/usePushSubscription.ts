import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from '../components/ui/sonner';
import { api } from '../api';
import type { PushSubscriptionInfo } from '../types';

export function browserLabel(ua: string): string {
  // Every browser on an iPhone says "Safari"; the others add a name of their own.
  if (/CriOS/i.test(ua)) return 'Chrome on iOS';
  if (/FxiOS/i.test(ua)) return 'Firefox on iOS';
  if (/EdgiOS/i.test(ua)) return 'Edge on iOS';
  if (/Firefox/i.test(ua)) {
    if (/Android/i.test(ua)) return 'Firefox on Android';
    if (/Mac/i.test(ua)) return 'Firefox on macOS';
    if (/Windows/i.test(ua)) return 'Firefox on Windows';
    if (/Linux/i.test(ua)) return 'Firefox on Linux';
    return 'Firefox';
  }
  if (/Chrome/i.test(ua) && !/Edg/i.test(ua)) {
    if (/Android/i.test(ua)) return 'Chrome on Android';
    if (/CrOS/i.test(ua)) return 'Chrome on ChromeOS';
    if (/Mac/i.test(ua)) return 'Chrome on macOS';
    if (/Windows/i.test(ua)) return 'Chrome on Windows';
    if (/Linux/i.test(ua)) return 'Chrome on Linux';
    return 'Chrome';
  }
  if (/Edg/i.test(ua)) return 'Edge';
  if (/Safari/i.test(ua)) {
    if (/iPhone|iPad/i.test(ua)) return 'Safari on iOS';
    return 'Safari on macOS';
  }
  return 'Browser';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

/** Race a promise against a timeout; rejects with a descriptive error on expiry. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `${label} timed out — the service worker may have failed to install. ` +
              'Mobile browsers require a trusted TLS certificate for service workers, ' +
              'even if the page itself loads with a self-signed cert.'
          )
        ),
      ms
    );
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

function uint8ArraysEqual(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function getApplicationServerKeyBytes(
  key: ArrayBuffer | ArrayBufferView | null | undefined
): Uint8Array | null {
  if (!key) return null;
  if (ArrayBuffer.isView(key)) {
    return new Uint8Array(key.buffer, key.byteOffset, key.byteLength);
  }
  return new Uint8Array(key);
}

/** The endpoint this browser last registered: it wants notifications. Not synced. */
export const PUSH_ENDPOINT_KEY = 'meshshack-push-endpoint';

function rememberEndpoint(endpoint: string | null): void {
  try {
    if (endpoint) localStorage.setItem(PUSH_ENDPOINT_KEY, endpoint);
    else localStorage.removeItem(PUSH_ENDPOINT_KEY);
  } catch {
    // Storage may be off; then a dropped device is not noticed.
  }
}

function rememberedEndpoint(): string | null {
  try {
    return localStorage.getItem(PUSH_ENDPOINT_KEY);
  } catch {
    return null;
  }
}

function register(pushSub: PushSubscription) {
  const json = pushSub.toJSON();
  return api.pushSubscribe({
    endpoint: json.endpoint!,
    p256dh: json.keys!.p256dh!,
    auth: json.keys!.auth!,
    label: browserLabel(navigator.userAgent),
  });
}

export interface PushSubscriptionState {
  isSupported: boolean;
  isSubscribed: boolean;
  currentSubscriptionId: string | null;
  allSubscriptions: PushSubscriptionInfo[];
  /** Global list of push-enabled conversation state keys (device-independent). */
  pushConversations: string[];
  /** False until the server has sent that list. */
  conversationsLoaded: boolean;
  loading: boolean;
  subscribe: () => Promise<string | null>;
  unsubscribe: () => Promise<void>;
  /** Toggle a conversation in the global push list (device-independent). */
  toggleConversation: (conversationKey: string) => Promise<void>;
  isConversationPushEnabled: (conversationKey: string) => boolean;
  deleteSubscription: (subscriptionId: string) => Promise<void>;
  testPush: (subscriptionId: string) => Promise<void>;
  refreshSubscriptions: () => Promise<PushSubscriptionInfo[]>;
  refreshConversations: () => Promise<void>;
}

const NO_CONVERSATIONS: string[] = [];

export function usePushSubscription(): PushSubscriptionState {
  const [isSupported, setIsSupported] = useState(false);
  const [currentSubscriptionId, setCurrentSubscriptionId] = useState<string | null>(null);
  const [allSubscriptions, setAllSubscriptions] = useState<PushSubscriptionInfo[]>([]);
  const [loadedConversations, setPushConversations] = useState<string[] | null>(null);
  const pushConversations = loadedConversations ?? NO_CONVERSATIONS;
  const [loading, setLoading] = useState(false);
  const vapidKeyRef = useRef<string | null>(null);
  const subscribeRef = useRef<(fresh?: boolean) => Promise<string | null>>(async () => null);

  const reconcileCurrentSubscription = useCallback(
    (subs: PushSubscriptionInfo[], endpoint: string | null) => {
      setAllSubscriptions(subs);
      if (!endpoint) {
        setCurrentSubscriptionId(null);
        return;
      }
      const match = subs.find((sub) => sub.endpoint === endpoint);
      setCurrentSubscriptionId(match?.id ?? null);
    },
    []
  );

  useEffect(() => {
    const supported =
      window.isSecureContext &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;
    setIsSupported(supported);

    if (supported) {
      // Always load all registered devices so Settings can manage them even
      // when this particular browser isn't subscribed.
      const subsPromise = api.getPushSubscriptions().catch(() => null);

      subsPromise.then((subs) => subs && setAllSubscriptions(subs));

      // Check if THIS browser has an active push subscription and match it to a
      // backend record. `ready` never settles when the service worker failed to
      // install (e.g. mobile + self-signed cert), and nothing here waits for it.
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then(async (sub) => {
          const existing = await subsPromise;
          if (!existing) return; // not known: say nothing about this device
          const endpoint = sub?.endpoint ?? null;
          reconcileCurrentSubscription(existing, endpoint);
          if (endpoint && existing.some((s) => s.endpoint === endpoint)) {
            rememberEndpoint(endpoint);
            return;
          }
          const remembered = rememberedEndpoint();
          if (!remembered) return;
          if (sub && endpoint !== remembered) {
            // The browser moved to a new endpoint by itself.
            await register(sub);
            rememberEndpoint(endpoint);
            reconcileCurrentSubscription(await api.getPushSubscriptions(), endpoint);
            return;
          }
          // Expired, or removed from another device: ask, once.
          const blocked = Notification.permission === 'denied';
          toast.warning('Notifications stopped on this device', {
            id: 'push-stopped',
            duration: Infinity,
            description: blocked
              ? 'They are blocked in the settings of this browser or phone.'
              : 'It is no longer registered for them.',
            ...(!blocked && {
              action: { label: 'Turn on again', onClick: () => void subscribeRef.current(true) },
            }),
            onDismiss: () => rememberEndpoint(null),
          });
        })
        .catch(() => {});

      // Load global conversation list
      api
        .getPushConversations()
        .then(setPushConversations)
        .catch(() => {});
    }
  }, [reconcileCurrentSubscription]);

  const refreshSubscriptions = useCallback(async () => {
    try {
      const subs = await api.getPushSubscriptions();
      const reg = await withTimeout(
        navigator.serviceWorker.ready,
        10_000,
        'Service worker activation'
      );
      const sub = await reg.pushManager.getSubscription();
      reconcileCurrentSubscription(subs, sub?.endpoint ?? null);
      return subs;
    } catch {
      return [];
    }
  }, [reconcileCurrentSubscription]);

  const refreshConversations = useCallback(async () => {
    try {
      const convos = await api.getPushConversations();
      setPushConversations(convos);
    } catch {
      // best effort
    }
  }, []);

  // `fresh` drops the browser's subscription first: the push service gave up on it.
  const subscribe = useCallback(
    async (fresh = false): Promise<string | null> => {
      if (!isSupported) return null;
      setLoading(true);
      try {
        const resp = await api.getVapidPublicKey();
        vapidKeyRef.current = resp.public_key;
        const vapidKeyBytes = urlBase64ToUint8Array(resp.public_key);

        const reg = await withTimeout(
          navigator.serviceWorker.ready,
          3_000,
          'Service worker activation'
        );
        let pushSub = await reg.pushManager.getSubscription();
        const existingKeyBytes = getApplicationServerKeyBytes(
          pushSub?.options?.applicationServerKey
        );
        const requiresRecreate =
          pushSub !== null && (fresh || !uint8ArraysEqual(existingKeyBytes, vapidKeyBytes));

        if (requiresRecreate) {
          await pushSub!.unsubscribe();
          pushSub = null;
        }

        if (!pushSub) {
          pushSub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: vapidKeyBytes.buffer as ArrayBuffer,
          });
        }

        const result = await register(pushSub);
        rememberEndpoint(pushSub.endpoint);

        setCurrentSubscriptionId(result.id);
        await refreshSubscriptions();
        return result.id;
      } catch (err) {
        console.error('Push subscribe failed:', err);
        toast.error('Failed to enable push notifications', {
          description: err instanceof Error ? err.message : 'Check that notifications are allowed',
          duration: 8_000,
        });
        return null;
      } finally {
        setLoading(false);
      }
    },
    [isSupported, refreshSubscriptions]
  );

  subscribeRef.current = subscribe;

  const unsubscribe = useCallback(async () => {
    setLoading(true);
    rememberEndpoint(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const pushSub = await reg.pushManager.getSubscription();
      if (pushSub) await pushSub.unsubscribe();

      if (currentSubscriptionId) {
        await api.deletePushSubscription(currentSubscriptionId).catch(() => {});
      }

      setCurrentSubscriptionId(null);
      await refreshSubscriptions();
    } catch (err) {
      console.error('Push unsubscribe failed:', err);
    } finally {
      setLoading(false);
    }
  }, [currentSubscriptionId, refreshSubscriptions]);

  const toggleConversation = useCallback(async (conversationKey: string) => {
    try {
      const updated = await api.togglePushConversation(conversationKey);
      setPushConversations(updated);
    } catch {
      toast.error('Failed to update push preferences');
    }
  }, []);

  const isConversationPushEnabled = useCallback(
    (conversationKey: string): boolean => {
      return pushConversations.includes(conversationKey);
    },
    [pushConversations]
  );

  const deleteSubscription = useCallback(
    async (subscriptionId: string) => {
      await api.deletePushSubscription(subscriptionId);
      if (subscriptionId === currentSubscriptionId) {
        setCurrentSubscriptionId(null);
        rememberEndpoint(null);
        try {
          const reg = await navigator.serviceWorker.ready;
          const pushSub = await reg.pushManager.getSubscription();
          if (pushSub) await pushSub.unsubscribe();
        } catch {
          // best effort
        }
      }
      await refreshSubscriptions();
    },
    [currentSubscriptionId, refreshSubscriptions]
  );

  const testPush = useCallback(
    async (subscriptionId: string) => {
      try {
        await api.testPushSubscription(subscriptionId);
        toast.success('Test notification sent');
      } catch (err) {
        toast.error('Test notification failed', {
          description: err instanceof Error ? err.message : undefined,
        });
      }
      // It may have been counted, or have shown that the device is gone.
      await refreshSubscriptions();
    },
    [refreshSubscriptions]
  );

  return {
    isSupported,
    isSubscribed: !!currentSubscriptionId,
    currentSubscriptionId,
    allSubscriptions,
    pushConversations,
    conversationsLoaded: loadedConversations !== null,
    loading,
    subscribe,
    unsubscribe,
    toggleConversation,
    isConversationPushEnabled,
    deleteSubscription,
    testPush,
    refreshSubscriptions,
    refreshConversations,
  };
}
