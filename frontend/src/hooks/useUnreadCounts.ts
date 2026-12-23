import type { ReadStatePayload } from '../wsEvents';
import { useState, useCallback, useEffect, useRef } from 'react';
import { api } from '../api';
import {
  getLastMessageTimes,
  setLastMessageTime,
  renameConversationTimeKey,
  getStateKey,
  type ConversationTimes,
} from '../utils/conversationState';
import type { Channel, Contact, Conversation, Message, UnreadCounts } from '../types';
import { takePrefetchOrFetch } from '../prefetch';
import { isPageInView } from '../utils/pageInView';

/** How long to gather messages arriving in the open conversation before one mark-read. */
const ACTIVE_READ_DELAY_MS = 1000;
/** Minimum gap between unread refreshes triggered by the tab becoming visible. */
const VISIBLE_REFRESH_MIN_MS = 60_000;

type UnreadTrackedConversation = Conversation & { type: 'channel' | 'contact' };

function isUnreadTrackedConversation(
  conversation: Conversation | null
): conversation is UnreadTrackedConversation {
  return conversation?.type === 'channel' || conversation?.type === 'contact';
}

interface UseUnreadCountsResult {
  unreadCounts: Record<string, number>;
  /** Tracks which conversations have unread messages that mention the user */
  mentions: Record<string, boolean>;
  lastMessageTimes: ConversationTimes;
  unreadLastReadAts: Record<string, number | null>;
  /** stateKey -> id of the oldest unread message, for placing the unread divider. */
  firstUnreadIds: Record<string, number | null>;
  openedUnread: OpenedUnread | null;
  recordMessageEvent: (args: {
    msg: Message;
    activeConversation: boolean;
    isNewMessage: boolean;
    hasMention?: boolean;
  }) => void;
  renameConversationState: (oldStateKey: string, newStateKey: string) => void;
  removeConversationState: (stateKey: string) => void;
  markAllRead: () => void;
  refreshUnreads: () => Promise<void>;
  /** Apply a read made in another tab or device (stateKey null: everything). */
  applyRemoteRead: (read: ReadStatePayload) => void;
  /** Mark a conversation unread from one message onwards ("Mark unread from here"). */
  markUnreadFrom: (message: Message) => Promise<void>;
  /** Mark a conversation unread from its newest received message. */
  markConversationUnread: (type: 'channel' | 'contact', id: string) => Promise<void>;
  /** Mark one conversation read, open or not. */
  markConversationRead: (type: 'channel' | 'contact', id: string) => void;
}

/** Where the unreads of a conversation begin, as of the moment it was opened. */
export interface OpenedUnread {
  stateKey: string;
  messageId: number | null;
  lastReadAt: number | null;
}

export function useUnreadCounts(
  channels: Channel[],
  contacts: Contact[],
  activeConversation: Conversation | null,
  /** False until the startup channel and contact loads have both finished. */
  listsLoaded = true
): UseUnreadCountsResult {
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [mentions, setMentions] = useState<Record<string, boolean>>({});
  const [lastMessageTimes, setLastMessageTimes] = useState<ConversationTimes>(getLastMessageTimes);
  const [unreadLastReadAts, setUnreadLastReadAts] = useState<Record<string, number | null>>({});
  const [firstUnreadIds, setFirstUnreadIds] = useState<Record<string, number | null>>({});

  // The conversation that was already open when the first unreads arrived, if it
  // had any. Its count is never shown, but it still gets an unread divider.
  const [openedUnread, setOpenedUnread] = useState<OpenedUnread | null>(null);
  const firstUnreadsAppliedRef = useRef(false);

  // Track active conversation via ref so applyUnreads can filter without
  // destabilizing the callback chain (avoids re-creating fetchUnreads on
  // every conversation switch).
  const activeConvRef = useRef(activeConversation);
  activeConvRef.current = activeConversation;

  // The open conversation the user marked unread: leaving it keeps it unread.
  const keepUnreadKeyRef = useRef<string | null>(null);

  // The open conversation when messages came in while the page was out of view:
  // unread until the user comes back to it.
  const unseenKeyRef = useRef<string | null>(null);

  // Apply unreads data to state, filtering out the active conversation
  // (the user is already viewing it, so its count should stay at 0).
  const applyUnreads = useCallback((data: UnreadCounts) => {
    const ac = activeConvRef.current;
    const viewedKey = isUnreadTrackedConversation(ac) ? getStateKey(ac.type, ac.id) : null;
    // A conversation marked unread by hand keeps its server count while open,
    // and so does one that is open in a page nobody is looking at.
    const activeKey = viewedKey !== keepUnreadKeyRef.current && isPageInView() ? viewedKey : null;

    if (!firstUnreadsAppliedRef.current) {
      firstUnreadsAppliedRef.current = true;
      if (activeKey && data.counts[activeKey] > 0) {
        setOpenedUnread({
          stateKey: activeKey,
          messageId: data.first_unread_ids?.[activeKey] ?? null,
          lastReadAt: data.last_read_ats[activeKey] ?? null,
        });
      }
    }

    if (activeKey) {
      const counts = { ...data.counts };
      const mentionsData = { ...data.mentions };
      delete counts[activeKey];
      delete mentionsData[activeKey];
      setUnreadCounts(counts);
      setMentions(mentionsData);
    } else {
      setUnreadCounts(data.counts);
      setMentions(data.mentions);
    }

    setUnreadLastReadAts(data.last_read_ats);
    setFirstUnreadIds(data.first_unread_ids ?? {});

    if (Object.keys(data.last_message_times).length > 0) {
      for (const [key, ts] of Object.entries(data.last_message_times)) {
        setLastMessageTime(key, ts);
      }
      setLastMessageTimes(getLastMessageTimes());
    }
  }, []);

  // Fetch unreads from the server-side endpoint.
  // Also re-marks the active conversation as read so the server's last_read_at
  // stays current (otherwise subsequent fetches would re-report the same unreads).
  const fetchUnreads = useCallback(async () => {
    try {
      applyUnreads(await api.getUnreads());
    } catch (err) {
      console.error('Failed to fetch unreads:', err);
    }
    const ac = activeConvRef.current;
    if (
      isUnreadTrackedConversation(ac) &&
      getStateKey(ac.type, ac.id) === keepUnreadKeyRef.current
    ) {
      return; // marked unread by hand: leave it unread
    }
    if (isUnreadTrackedConversation(ac) && !isPageInView()) {
      unseenKeyRef.current = getStateKey(ac.type, ac.id);
      return;
    }
    if (ac?.type === 'channel') {
      api.markChannelRead(ac.id).catch(() => {});
    } else if (ac?.type === 'contact') {
      api.markContactRead(ac.id).catch(() => {});
    }
  }, [applyUnreads]);

  // On mount, consume the prefetched promise (started in index.html before
  // React loaded) or fall back to a fresh fetch.
  // Re-fetch when channel/contact count changes mid-session (new sync,
  // channel added, etc.). The counts seen once both startup loads finish are
  // the baseline: the lists filling in at startup are not a change, and
  // re-fetching for them tripled the startup unreads (and mark-read) requests.
  // After that, any count change triggers a refresh, even if the other
  // collection is still empty.
  const channelsLen = channels.length;
  const contactsLen = contacts.length;
  const hasObservedCountsRef = useRef(false);
  useEffect(() => {
    takePrefetchOrFetch('unreads', api.getUnreads)
      .then(applyUnreads)
      .catch((err) => {
        console.error('Failed to fetch unreads:', err);
      });
  }, [applyUnreads]);
  useEffect(() => {
    if (!listsLoaded) return;
    if (!hasObservedCountsRef.current) {
      hasObservedCountsRef.current = true;
      return;
    }
    fetchUnreads();
  }, [channelsLen, contactsLen, listsLoaded, fetchUnreads]);

  // Mark conversation as read when user views it. Keyed on the conversation's
  // identity, not the object: the same conversation is re-set with a fresh
  // object (name resolved once lists load, etc.) and each one re-POSTed mark-read.
  // Calls server API to persist read state across devices
  // Messages that arrive while a conversation is open are read on screen, but
  // the server only learns that from a mark-read. Without one, its last_read_at
  // stays at the moment the conversation was opened, and the next unreads fetch
  // (reload, reconnect, list change) reports everything since then as unread.
  // Coalesce bursts into one request; flush when the user leaves.
  const pendingReadRef = useRef<{ type: 'channel' | 'contact'; id: string } | null>(null);
  const pendingReadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushPendingRead = useCallback(() => {
    if (pendingReadTimerRef.current) {
      clearTimeout(pendingReadTimerRef.current);
      pendingReadTimerRef.current = null;
    }
    const pending = pendingReadRef.current;
    pendingReadRef.current = null;
    if (!pending) return;
    const request =
      pending.type === 'channel'
        ? api.markChannelRead(pending.id)
        : api.markContactRead(pending.id);
    request.catch((err) => {
      console.error('Failed to mark conversation as read on server:', err);
    });
  }, []);
  const scheduleActiveRead = useCallback(
    (type: 'channel' | 'contact', id: string) => {
      const pending = pendingReadRef.current;
      if (pending && (pending.type !== type || pending.id !== id)) flushPendingRead();
      pendingReadRef.current = { type, id };
      if (!pendingReadTimerRef.current) {
        pendingReadTimerRef.current = setTimeout(flushPendingRead, ACTIVE_READ_DELAY_MS);
      }
    },
    [flushPendingRead]
  );
  useEffect(() => flushPendingRead, [flushPendingRead]);

  const readable = isUnreadTrackedConversation(activeConversation) ? activeConversation : null;
  const readableType = readable?.type ?? null;
  const readableId = readable?.id ?? null;
  const markRead = useCallback((type: 'channel' | 'contact', id: string) => {
    const key = getStateKey(type, id);
    if (unseenKeyRef.current === key) unseenKeyRef.current = null;

    // Update local state immediately for responsive UI
    setUnreadCounts((prev) => {
      if (prev[key]) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return prev;
    });

    // Also clear mentions for this conversation
    setMentions((prev) => {
      if (prev[key]) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return prev;
    });

    // Persist to server (fire-and-forget, errors logged but not blocking)
    if (type === 'channel') {
      api.markChannelRead(id).catch((err) => {
        console.error('Failed to mark channel as read on server:', err);
      });
    } else {
      api.markContactRead(id).catch((err) => {
        console.error('Failed to mark contact as read on server:', err);
      });
    }
  }, []);

  useEffect(() => {
    if (!readableType || !readableId) return;
    const key = getStateKey(readableType, readableId);
    if (isPageInView()) markRead(readableType, readableId);
    else unseenKeyRef.current = key;

    // Coming back to the page: what came in meanwhile is now being read.
    // Deferred, as focus events fire before hasFocus() changes in some browsers.
    const onReturn = () => {
      window.setTimeout(() => {
        if (unseenKeyRef.current === key && isPageInView()) markRead(readableType, readableId);
      }, 0);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    // Leaving: send any mark-read still waiting for this conversation now, and
    // forget its unread boundary. Everything up to here has been seen; keeping
    // the old boundary would make the next unread message reuse it, and the
    // divider would come back above messages the user already read.
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
      if (keepUnreadKeyRef.current === key) {
        keepUnreadKeyRef.current = null;
        return;
      }
      flushPendingRead();
      if (unseenKeyRef.current === key) {
        unseenKeyRef.current = null;
        return;
      }
      const leftAt = Math.floor(Date.now() / 1000);
      setFirstUnreadIds((prev) => {
        if (prev[key] == null) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setUnreadLastReadAts((prev) => ({ ...prev, [key]: leftAt }));
    };
  }, [readableType, readableId, flushPendingRead, markRead]);

  const incrementUnread = useCallback(
    (stateKey: string, messageId: number, hasMention?: boolean) => {
      setUnreadCounts((prev) => ({
        ...prev,
        [stateKey]: (prev[stateKey] || 0) + 1,
      }));
      // Counts move live over the socket, but first_unread_ids only arrives with a
      // full /unreads fetch. Without seeding it here, a conversation that goes from
      // read to unread while the app is open has a count but no boundary, and the
      // divider silently never renders. Only the transition matters: once a
      // boundary exists, later messages are not the *first* unread.
      setFirstUnreadIds((prev) =>
        prev[stateKey] != null ? prev : { ...prev, [stateKey]: messageId }
      );
      if (hasMention) {
        setMentions((prev) => ({
          ...prev,
          [stateKey]: true,
        }));
      }
    },
    []
  );

  const recordMessageEvent = useCallback(
    ({
      msg,
      activeConversation: isActiveConversation,
      isNewMessage,
      hasMention,
    }: {
      msg: Message;
      activeConversation: boolean;
      isNewMessage: boolean;
      hasMention?: boolean;
    }) => {
      let convType: 'channel' | 'contact' | null = null;
      if (msg.type === 'CHAN' && msg.conversation_key) {
        convType = 'channel';
      } else if (msg.type === 'PRIV' && msg.conversation_key) {
        convType = 'contact';
      }

      if (!convType) {
        return;
      }
      const stateKey = getStateKey(convType, msg.conversation_key);

      const timestamp = msg.received_at || Math.floor(Date.now() / 1000);
      const updated = setLastMessageTime(stateKey, timestamp);
      setLastMessageTimes(updated);

      // A conversation marked unread by hand stays unread while it is open.
      const keptUnread = keepUnreadKeyRef.current === stateKey;
      if (msg.outgoing || !isNewMessage) return;
      if (isActiveConversation && !keptUnread && isPageInView()) {
        scheduleActiveRead(convType, msg.conversation_key);
        return;
      }
      if (isActiveConversation && !keptUnread) unseenKeyRef.current = stateKey;
      incrementUnread(stateKey, msg.id, hasMention);
    },
    [incrementUnread, scheduleActiveRead]
  );

  const renameConversationState = useCallback((oldStateKey: string, newStateKey: string) => {
    if (oldStateKey === newStateKey) return;

    setUnreadCounts((prev) => {
      if (!(oldStateKey in prev)) return prev;
      const next = { ...prev };
      next[newStateKey] = (next[newStateKey] || 0) + next[oldStateKey];
      delete next[oldStateKey];
      return next;
    });

    setMentions((prev) => {
      if (!(oldStateKey in prev)) return prev;
      const next = { ...prev };
      next[newStateKey] = next[newStateKey] || next[oldStateKey];
      delete next[oldStateKey];
      return next;
    });

    setFirstUnreadIds((prev) => {
      if (!(oldStateKey in prev)) return prev;
      const next = { ...prev };
      next[newStateKey] = next[newStateKey] ?? next[oldStateKey];
      delete next[oldStateKey];
      return next;
    });

    setLastMessageTimes(renameConversationTimeKey(oldStateKey, newStateKey));
  }, []);

  const removeConversationState = useCallback((stateKey: string) => {
    setUnreadCounts((prev) => {
      if (!(stateKey in prev)) return prev;
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
    setMentions((prev) => {
      if (!(stateKey in prev)) return prev;
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
    setFirstUnreadIds((prev) => {
      if (!(stateKey in prev)) return prev;
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
    setUnreadLastReadAts((prev) => {
      if (!(stateKey in prev)) return prev;
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
  }, []);

  // A read made elsewhere. Applied locally rather than by refetching: a refetch
  // re-marks this tab's open conversation, which the server broadcasts again,
  // and two tabs would keep triggering each other.
  //
  // The open conversation is left alone: its badge is already clear, and its
  // unread divider was placed from the read state at the time it was opened.
  // This tab's own mark-read comes back through here too, and must not move it.
  // The conversation was marked unread from one message on, here or in
  // another tab: show it, and keep it unread while it stays open.
  const applyMarkedUnread = useCallback(
    (key: string, lastReadAt: number, fromId: number, unreadCount: number) => {
      const pending = pendingReadRef.current;
      if (pending && getStateKey(pending.type, pending.id) === key) {
        // A queued mark-read for this conversation would undo it.
        pendingReadRef.current = null;
        if (pendingReadTimerRef.current) {
          clearTimeout(pendingReadTimerRef.current);
          pendingReadTimerRef.current = null;
        }
      }
      const ac = activeConvRef.current;
      if (isUnreadTrackedConversation(ac) && getStateKey(ac.type, ac.id) === key) {
        keepUnreadKeyRef.current = key;
        unseenKeyRef.current = null;
      }
      setUnreadCounts((prev) => ({ ...prev, [key]: unreadCount }));
      setFirstUnreadIds((prev) => ({ ...prev, [key]: fromId }));
      setUnreadLastReadAts((prev) => ({ ...prev, [key]: lastReadAt }));
    },
    []
  );

  const applyRemoteRead = useCallback(
    (read: ReadStatePayload) => {
      const { state_key: stateKey, last_read_at: lastReadAt } = read;
      if (stateKey !== null && read.unread_from_id != null) {
        applyMarkedUnread(stateKey, lastReadAt, read.unread_from_id, read.unread_count ?? 0);
        return;
      }
      const ac = activeConvRef.current;
      const activeKey = isUnreadTrackedConversation(ac) ? getStateKey(ac.type, ac.id) : null;
      if (
        activeKey !== null &&
        (unseenKeyRef.current === activeKey || keepUnreadKeyRef.current === activeKey) &&
        (stateKey === null || stateKey === activeKey)
      ) {
        // Came in while this page was out of view, or marked unread by hand, and
        // read on another device.
        unseenKeyRef.current = null;
        keepUnreadKeyRef.current = null;
        const drop = <T>({ [activeKey]: _, ...rest }: Record<string, T>) => rest;
        setUnreadCounts(drop);
        setMentions(drop);
      }
      if (stateKey !== null && stateKey === activeKey) return;
      const affected = (key: string) =>
        key !== activeKey && (stateKey === null || key === stateKey);
      const clear = <T>(prev: Record<string, T>): Record<string, T> => {
        if (!Object.keys(prev).some(affected)) return prev;
        const next = { ...prev };
        for (const key of Object.keys(next)) if (affected(key)) delete next[key];
        return next;
      };
      setUnreadCounts(clear);
      setMentions(clear);
      setFirstUnreadIds(clear);
      setUnreadLastReadAts((prev) => {
        if (stateKey !== null) return { ...prev, [stateKey]: lastReadAt };
        const next = { ...prev };
        for (const key of Object.keys(next)) if (affected(key)) next[key] = lastReadAt;
        return next;
      });
    },
    [applyMarkedUnread]
  );

  // Coming back to a tab that was hidden (a phone wakes, a laptop opens) may
  // have missed socket events. Refresh then, at most once a minute.
  const lastVisibleRefreshRef = useRef(0);
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastVisibleRefreshRef.current < VISIBLE_REFRESH_MIN_MS) return;
      lastVisibleRefreshRef.current = now;
      void fetchUnreads();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [fetchUnreads]);

  // Mark all conversations as read
  // Calls single bulk API endpoint to persist read state
  const markAllRead = useCallback(() => {
    // Update local state immediately
    keepUnreadKeyRef.current = null;
    setUnreadCounts({});
    setMentions({});
    setUnreadLastReadAts({});
    setFirstUnreadIds({});

    // Persist to server with single bulk request
    api.markAllRead().catch((err) => {
      console.error('Failed to mark all as read on server:', err);
    });
  }, []);

  const markUnreadFrom = useCallback(
    async (message: Message) => {
      const result = await api.markUnreadFrom(message.id);
      applyMarkedUnread(result.state_key, result.last_read_at, message.id, result.unread_count);
    },
    [applyMarkedUnread]
  );

  const markConversationUnread = useCallback(
    async (type: 'channel' | 'contact', id: string) => {
      const result = await (type === 'channel'
        ? api.markChannelUnread(id)
        : api.markContactUnread(id));
      applyMarkedUnread(
        result.state_key,
        result.last_read_at,
        result.unread_from_id,
        result.unread_count
      );
    },
    [applyMarkedUnread]
  );

  // The unread divider's boundary is dropped by the read_state event that the
  // server sends back for this.
  const markConversationRead = useCallback(
    (type: 'channel' | 'contact', id: string) => {
      if (keepUnreadKeyRef.current === getStateKey(type, id)) keepUnreadKeyRef.current = null;
      markRead(type, id);
    },
    [markRead]
  );

  return {
    unreadCounts,
    mentions,
    lastMessageTimes,
    unreadLastReadAts,
    firstUnreadIds,
    openedUnread,
    recordMessageEvent,
    renameConversationState,
    removeConversationState,
    markAllRead,
    refreshUnreads: fetchUnreads,
    applyRemoteRead,
    markUnreadFrom,
    markConversationUnread,
    markConversationRead,
  };
}
