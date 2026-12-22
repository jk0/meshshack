import { useEffect, useRef, useCallback } from 'react';
import { api } from './api';

import { setDmDelivery, syncDmRetries } from './stores/dmDeliveryStore';
import { isOffline } from './stores/offlineStore';
import { noteReaction, refreshReactions } from './stores/reactionStore';
import { setMessageSaved, syncSavedMessages } from './stores/savedMessagesStore';
import type { Channel, HealthStatus, Contact, Message, MessagePath, RawPacket } from './types';
import { parseWsEvent, type ReadStatePayload } from './wsEvents';
import { applyLivePreferences } from './utils/livePreferences';
import { isPageInView } from './utils/pageInView';

/** How long a connection may take to answer when the page is shown again. */
const WAKE_REPLY_MS = 6000;

interface ErrorEvent {
  message: string;
  details?: string;
}

interface SuccessEvent {
  message: string;
  details?: string;
}

export interface UseWebSocketOptions {
  onHealth?: (health: HealthStatus) => void;
  onMessage?: (message: Message) => void;
  onContact?: (contact: Contact) => void;
  onContactResolved?: (previousPublicKey: string, contact: Contact) => void;
  onContactDeleted?: (publicKey: string) => void;
  onChannel?: (channel: Channel) => void;
  onChannelDeleted?: (key: string) => void;
  onRawPacket?: (packet: RawPacket) => void;
  onMessageAcked?: (
    messageId: number,
    ackCount: number,
    paths?: MessagePath[],
    packetId?: number | null
  ) => void;
  onMessageDeleted?: (messageId: number) => void;
  /** Another tab or device marked a conversation (null: everything) read. */
  onReadState?: (read: ReadStatePayload) => void;
  onError?: (error: ErrorEvent) => void;
  onSuccess?: (success: SuccessEvent) => void;
  onReconnect?: () => void;
  /** State key of the conversation on screen, whose messages need no push. */
  viewing?: string | null;
}

/** Without a touch, key or scroll for this long, nobody is assumed to be reading. */
const READING_MS = 2 * 60_000;

export function useWebSocket(options: UseWebSocketOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const shouldReconnectRef = useRef(true);
  const hasConnectedRef = useRef(false);
  const lastInputRef = useRef(Date.now());
  const sentViewingRef = useRef<string | null>(null);
  const awaitingReplyRef = useRef(false);

  /** Tell the server what is being read. It forgets after a while, so `repeat` says it again. */
  const reportViewing = useCallback((repeat = false) => {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    const reading = isPageInView() && Date.now() - lastInputRef.current < READING_MS;
    const viewing = (reading && optionsRef.current.viewing) || null;
    if (viewing === sentViewingRef.current && !(repeat && viewing)) return;
    sentViewingRef.current = viewing;
    ws.send(JSON.stringify({ type: 'viewing', conversation: viewing }));
  }, []);

  // Store options in ref to avoid stale closures in WebSocket handlers.
  // The onmessage callback captures this ref, and we keep the ref updated
  // with the latest handlers. This way, even though the WebSocket connection
  // is only created once, it always calls the current handlers.
  const optionsRef = useRef<UseWebSocketOptions>(options);

  // Keep the ref updated with latest options
  useEffect(() => {
    optionsRef.current = options;
    reportViewing();
  }, [options, reportViewing]);

  // Connect function - uses ref for handlers to avoid stale closures
  // No dependencies needed since we access handlers through ref
  const connect = useCallback(() => {
    // Determine WebSocket URL based on current location
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Resolve relative to the page so sub-path reverse proxies work
    const base = new URL('./api/ws', window.location.href);
    const wsUrl = `${protocol}//${base.host}${base.pathname}`;

    // Close any socket this one replaces, so at most one stays open. Detach its
    // handlers first: its late onclose must not touch the new socket.
    const previous = wsRef.current;
    if (previous) {
      previous.onopen = null;
      previous.onclose = null;
      previous.onerror = null;
      previous.onmessage = null;
      previous.close();
    }

    const ws = new WebSocket(wsUrl);
    awaitingReplyRef.current = false;

    ws.onopen = () => {
      // Connection established (or re-established after disconnect)
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      sentViewingRef.current = null;
      reportViewing();
      // Retry notices sent while disconnected (or before a reload) were missed.
      void syncDmRetries(api.getDmRetries);
      void syncSavedMessages();
      refreshReactions();
      // Opened offline, what is on screen is a saved copy: load it afresh.
      if (hasConnectedRef.current || isOffline()) {
        optionsRef.current.onReconnect?.();
      }
      hasConnectedRef.current = true;
    };

    ws.onclose = () => {
      // A replaced socket can report its close late (e.g. StrictMode remount);
      // it must not disturb the live one.
      if (wsRef.current !== ws) return;

      // Connection lost — will auto-reconnect after delay
      wsRef.current = null;

      if (!shouldReconnectRef.current) {
        return;
      }

      // Reconnect after 3 seconds
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = window.setTimeout(() => {
        // Reconnect attempt after disconnect
        connect();
      }, 3000);
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    ws.onmessage = (event) => {
      awaitingReplyRef.current = false;
      try {
        const msg = parseWsEvent(event.data);
        // Access handlers through ref to always use current versions
        const handlers = optionsRef.current;

        switch (msg.type) {
          case 'health':
            handlers.onHealth?.(msg.data as HealthStatus);
            break;
          case 'message':
            handlers.onMessage?.(msg.data as Message);
            noteReaction((msg.data as Message).text);
            break;
          case 'contact':
            handlers.onContact?.(msg.data as Contact);
            break;
          case 'contact_resolved': {
            const resolved = msg.data as {
              previous_public_key: string;
              contact: Contact;
            };
            handlers.onContactResolved?.(resolved.previous_public_key, resolved.contact);
            break;
          }
          case 'channel':
            handlers.onChannel?.(msg.data as Channel);
            break;
          case 'contact_deleted':
            handlers.onContactDeleted?.((msg.data as { public_key: string }).public_key);
            break;
          case 'channel_deleted':
            handlers.onChannelDeleted?.((msg.data as { key: string }).key);
            break;
          case 'raw_packet':
            handlers.onRawPacket?.(msg.data as RawPacket);
            break;
          case 'message_acked': {
            const ackData = msg.data as {
              message_id: number;
              ack_count: number;
              paths?: MessagePath[];
              packet_id?: number | null;
            };
            setDmDelivery(ackData.message_id, null);
            handlers.onMessageAcked?.(
              ackData.message_id,
              ackData.ack_count,
              ackData.paths,
              ackData.packet_id
            );
            break;
          }
          case 'read_state':
            handlers.onReadState?.(msg.data);
            break;
          case 'message_saved':
            setMessageSaved(msg.data.message_id, msg.data.saved);
            break;
          case 'dm_delivery':
            setDmDelivery(msg.data.message_id, {
              state: msg.data.state,
              attempt: msg.data.attempt,
              maxAttempts: msg.data.max_attempts,
            });
            break;
          case 'message_deleted':
            handlers.onMessageDeleted?.(msg.data.message_id);
            break;
          case 'error':
            handlers.onError?.(msg.data as ErrorEvent);
            break;
          case 'success':
            handlers.onSuccess?.(msg.data as SuccessEvent);
            break;
          case 'preferences':
            applyLivePreferences(msg.data);
            break;
          case 'pong':
            // Heartbeat response, ignore
            break;
          case 'unknown':
            console.warn('Unknown WebSocket message type:', msg.rawType);
        }
      } catch (e) {
        console.error('Failed to parse WebSocket message:', e);
      }
    };

    wsRef.current = ws;
  }, [reportViewing]); // Handlers are accessed through a ref

  useEffect(() => {
    shouldReconnectRef.current = true;
    connect();

    // Ping every 30 seconds to keep connection alive. After sleep or a network
    // change a dead socket can look open for minutes: when nothing at all came
    // back since the last ping, connect again, which also fetches what was missed.
    const pingInterval = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        if (awaitingReplyRef.current) {
          connect();
          return;
        }
        awaitingReplyRef.current = true;
        wsRef.current.send('ping');
      }
      reportViewing(true);
    }, 30000);

    // Shown again, on a phone often after sleep: find out now whether the
    // connection survived, not at the second ping from here.
    let wakeTimer: number | undefined;
    const checkConnection = () => {
      window.clearTimeout(wakeTimer);
      const ws = wsRef.current;
      if (ws?.readyState !== WebSocket.OPEN) return;
      awaitingReplyRef.current = true;
      ws.send('ping');
      wakeTimer = window.setTimeout(() => {
        if (wsRef.current === ws && awaitingReplyRef.current) connect();
      }, WAKE_REPLY_MS);
    };

    const onInput = () => {
      lastInputRef.current = Date.now();
      reportViewing();
    };
    // Focus events fire before hasFocus() changes in some browsers.
    const onFocusChange = () => window.setTimeout(() => reportViewing(), 0);
    const inputs = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const name of inputs) document.addEventListener(name, onInput, { passive: true });
    window.addEventListener('focus', onInput);
    window.addEventListener('blur', onFocusChange);
    // Sent at once: a phone may suspend the page right after hiding it.
    const onVisibility = () => {
      if (document.hidden) {
        window.clearTimeout(wakeTimer);
        reportViewing();
        return;
      }
      onInput();
      checkConnection();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      shouldReconnectRef.current = false;
      clearInterval(pingInterval);
      window.clearTimeout(wakeTimer);
      for (const name of inputs) document.removeEventListener(name, onInput);
      window.removeEventListener('focus', onInput);
      window.removeEventListener('blur', onFocusChange);
      document.removeEventListener('visibilitychange', onVisibility);
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [connect, reportViewing]);
}
