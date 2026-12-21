import { isPageInView } from '../utils/pageInView';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferenceSync } from '../utils/livePreferences';
import { toast } from '../components/ui/sonner';
import type { Message } from '../types';
import { getStateKey } from '../utils/conversationState';
import { storeSet } from '../utils/syncedStorage';

const STORAGE_KEY = 'meshcore_browser_notifications_enabled_by_conversation';
const NOTIFICATION_ICON_PATH = './favicon-256x256.png';

type NotificationPermissionState = NotificationPermission | 'unsupported';
type ConversationNotificationMap = Record<string, boolean>;

interface NotificationEnableToastInfo {
  level: 'success' | 'warning';
  title: string;
  description?: string;
}

interface NotificationEnvironment {
  protocol: string;
  isSecureContext: boolean;
}

function getConversationNotificationKey(type: 'channel' | 'contact', id: string): string {
  return getStateKey(type, id);
}

function readStoredEnabledMap(): ConversationNotificationMap {
  if (typeof window === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(([key, value]) => typeof key === 'string' && value === true)
    );
  } catch {
    return {};
  }
}

function writeStoredEnabledMap(enabledByConversation: ConversationNotificationMap) {
  if (typeof window === 'undefined') {
    return;
  }
  storeSet(STORAGE_KEY, JSON.stringify(enabledByConversation));
}

function getInitialPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

function shouldShowDesktopNotification(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return !isPageInView();
}

function getMessageConversationNotificationKey(message: Message): string | null {
  if (message.type === 'PRIV' && message.conversation_key) {
    return getConversationNotificationKey('contact', message.conversation_key);
  }
  if (message.type === 'CHAN' && message.conversation_key) {
    return getConversationNotificationKey('channel', message.conversation_key);
  }
  return null;
}

/** A room server post: stored under the room, written by someone else. */
export function isRoomPost(message: Pick<Message, 'type' | 'sender_key' | 'conversation_key'>) {
  const sender = (message.sender_key ?? '').toLowerCase();
  const room = message.conversation_key.toLowerCase();
  return (
    message.type === 'PRIV' &&
    sender.length > 0 &&
    !room.startsWith(sender) &&
    !sender.startsWith(room)
  );
}

function buildNotificationTitle(message: Message, roomServerName?: string | null): string {
  if (isRoomPost(message)) return `New post in ${roomServerName || 'a room'}`;
  if (message.type === 'PRIV') {
    return message.sender_name
      ? `New message from ${message.sender_name}`
      : `New message from ${message.conversation_key.slice(0, 12)}`;
  }

  const roomName = message.channel_name || message.conversation_key.slice(0, 8);
  return `New message in ${roomName}`;
}

function buildPreviewNotificationTitle(type: 'channel' | 'contact', label: string): string {
  return type === 'contact' ? `New message from ${label}` : `New message in ${label}`;
}

function buildMessageNotificationHash(message: Message): string | null {
  if (message.type === 'PRIV' && message.conversation_key) {
    const label = message.sender_name || message.conversation_key.slice(0, 12);
    return `#contact/${encodeURIComponent(message.conversation_key)}/${encodeURIComponent(label)}`;
  }
  if (message.type === 'CHAN' && message.conversation_key) {
    const label = message.channel_name || message.conversation_key.slice(0, 8);
    return `#channel/${encodeURIComponent(message.conversation_key)}/${encodeURIComponent(label)}`;
  }
  return null;
}

export function getNotificationEnableToastInfo(
  environment?: Partial<NotificationEnvironment>
): NotificationEnableToastInfo {
  if (typeof window === 'undefined') {
    return { level: 'success', title: 'Notifications enabled' };
  }

  const protocol = environment?.protocol ?? window.location.protocol;
  const isSecureContext = environment?.isSecureContext ?? window.isSecureContext;

  if (protocol === 'http:') {
    return {
      level: 'warning',
      title: 'Notifications enabled with warning',
      description:
        'Desktop notifications are on for this conversation, but you are using HTTP instead of HTTPS. Notifications will likely not work reliably.',
    };
  }

  // Best-effort heuristic only. Browsers do not expose certificate trust details
  // directly to page JS, so an HTTPS page that is not a secure context is the
  // closest signal we have for an untrusted/self-signed setup.
  if (protocol === 'https:' && !isSecureContext) {
    return {
      level: 'warning',
      title: 'Notifications enabled with warning',
      description:
        'Desktop notifications are on for this conversation, but your HTTPS connection is untrusted, such as a self-signed certificate. Notification delivery may be inconsistent depending on your browser.',
    };
  }

  return { level: 'success', title: 'Notifications enabled' };
}

/**
 * A conversation with its bell on notifies at most once per this many ms;
 * messages in between are summed up in one notification when it ends.
 * Mentions and DMs (`always`) notify right away, up to URGENT_PER_COOLDOWN per
 * conversation in that time, so a flood is summed up too. Same as the
 * server's Web Push.
 */
export const CONVERSATION_COOLDOWN_MS = 60_000;
export const URGENT_PER_COOLDOWN = 5;

interface HeldNotifications {
  count: number;
  title: string;
  hash: string | null;
}

export function useBrowserNotifications() {
  const lastShownRef = useRef<Map<string, number>>(new Map());
  const urgentShownRef = useRef<Map<string, number[]>>(new Map());
  const heldRef = useRef<Map<string, HeldNotifications>>(new Map());
  const [permission, setPermission] = useState<NotificationPermissionState>(getInitialPermission);
  const [enabledByConversation, setEnabledByConversation] =
    useState<ConversationNotificationMap>(readStoredEnabledMap);
  usePreferenceSync(() => setEnabledByConversation(readStoredEnabledMap()), STORAGE_KEY);

  useEffect(() => {
    setPermission(getInitialPermission());
  }, []);

  const isConversationNotificationsEnabled = useCallback(
    (type: 'channel' | 'contact', id: string) =>
      permission === 'granted' &&
      enabledByConversation[getConversationNotificationKey(type, id)] === true,
    [enabledByConversation, permission]
  );

  const toggleConversationNotifications = useCallback(
    async (type: 'channel' | 'contact', id: string, label: string) => {
      const conversationKey = getConversationNotificationKey(type, id);
      if (enabledByConversation[conversationKey]) {
        setEnabledByConversation((prev) => {
          const next = { ...prev };
          delete next[conversationKey];
          writeStoredEnabledMap(next);
          return next;
        });
        toast.success('Notifications disabled', {
          description: `Desktop notifications are off for ${label}.`,
        });
        return;
      }

      if (permission === 'unsupported') {
        toast.error('Notifications unavailable', {
          description: 'This browser does not support desktop notifications.',
        });
        return;
      }

      if (permission === 'denied') {
        toast.error('Notifications blocked', {
          description:
            'Desktop notifications are blocked by your browser. Allow notifications in browser settings, then try again. Non-HTTPS or untrusted HTTPS origins may also prevent notifications from working reliably.',
        });
        return;
      }

      const nextPermission = await window.Notification.requestPermission();
      setPermission(nextPermission);

      if (nextPermission === 'granted') {
        setEnabledByConversation((prev) => {
          const next = {
            ...prev,
            [conversationKey]: true,
          };
          writeStoredEnabledMap(next);
          return next;
        });
        new window.Notification(buildPreviewNotificationTitle(type, label), {
          body: 'Notifications will look like this. These require the tab to stay open, and will not be reliable on mobile.',
          icon: NOTIFICATION_ICON_PATH,
          tag: `meshcore-notification-preview-${conversationKey}`,
        });
        const toastInfo = getNotificationEnableToastInfo();
        if (toastInfo.level === 'warning') {
          toast.warning(toastInfo.title, {
            description: toastInfo.description,
          });
        } else {
          toast.success(toastInfo.title, {
            description: `Desktop notifications are on for ${label}.`,
          });
        }
        return;
      }

      toast.error('Notifications not enabled', {
        description:
          nextPermission === 'denied'
            ? 'Desktop notifications were denied by your browser. Allow notifications in browser settings, then try again.'
            : 'The browser permission request was dismissed.',
      });
    },
    [enabledByConversation, permission]
  );

  const notifyIncomingMessage = useCallback(
    (message: Message, options?: { always?: boolean; roomName?: string | null }) => {
      const conversationKey = getMessageConversationNotificationKey(message);
      // Read the live permission too: it can be granted outside this hook
      // (the "Notify me of mentions and DMs" switch asks for it).
      const granted =
        permission === 'granted' ||
        (typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted');
      if (
        !granted ||
        !conversationKey ||
        (enabledByConversation[conversationKey] !== true && options?.always !== true) ||
        !shouldShowDesktopNotification()
      ) {
        return;
      }

      const title = buildNotificationTitle(message, options?.roomName);
      const now = Date.now();
      let last = lastShownRef.current.get(conversationKey);
      let hold = last !== undefined && now - last < CONVERSATION_COOLDOWN_MS;
      if (options?.always === true) {
        const recent = (urgentShownRef.current.get(conversationKey) ?? []).filter(
          (t) => now - t < CONVERSATION_COOLDOWN_MS
        );
        hold = recent.length >= URGENT_PER_COOLDOWN;
        if (!hold) recent.push(now);
        urgentShownRef.current.set(conversationKey, recent);
        last = recent[0];
      }
      if (hold && last !== undefined) {
        const held = heldRef.current.get(conversationKey);
        if (held) {
          held.count += 1;
          held.title = title;
          return;
        }
        heldRef.current.set(conversationKey, {
          count: 1,
          title,
          hash: buildMessageNotificationHash(message),
        });
        setTimeout(
          () => {
            const done = heldRef.current.get(conversationKey);
            heldRef.current.delete(conversationKey);
            if (!done || !shouldShowDesktopNotification()) return;
            lastShownRef.current.set(conversationKey, Date.now());
            const summary = new window.Notification(done.title, {
              body: `${done.count} more new ${done.count === 1 ? 'message' : 'messages'}`,
              icon: NOTIFICATION_ICON_PATH,
              tag: `meshcore-held-${conversationKey}-${Date.now()}`,
            });
            summary.onclick = () => {
              if (done.hash) {
                window.open(
                  `${window.location.origin}${window.location.pathname}${done.hash}`,
                  '_self'
                );
              }
              window.focus();
              summary.close();
            };
          },
          CONVERSATION_COOLDOWN_MS - (now - last)
        );
        return;
      }
      lastShownRef.current.set(conversationKey, now);

      const body =
        isRoomPost(message) && message.sender_name
          ? `${message.sender_name}: ${message.text}`
          : message.text;
      const notification = new window.Notification(title, {
        body,
        icon: NOTIFICATION_ICON_PATH,
        tag: `meshcore-message-${message.id}`,
      });

      notification.onclick = () => {
        const hash = buildMessageNotificationHash(message);
        if (hash) {
          window.open(`${window.location.origin}${window.location.pathname}${hash}`, '_self');
        }
        window.focus();
        notification.close();
      };
    },
    [enabledByConversation, permission]
  );

  return {
    notificationsSupported: permission !== 'unsupported',
    notificationsPermission: permission,
    isConversationNotificationsEnabled,
    toggleConversationNotifications,
    notifyIncomingMessage,
  };
}
