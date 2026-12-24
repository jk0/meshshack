import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSAGE_PAGE_SIZE } from '../utils/messagePage';
import { toast } from '../components/ui/sonner';
import { api, isAbortError } from '../api';
import { takePrefetchedMessages } from '../prefetch';
import { isOffline } from '../stores/offlineStore';
import type { Contact, Conversation, Message, MessagePath } from '../types';
import { getMessageContentKey } from '../utils/messageIdentity';
import { isMessageBlocked } from './useRealtimeAppState';

const MAX_PENDING_ACKS = 500;
// Backend cap on /api/messages `limit`; the unblock refetch asks for the whole loaded window.
const MAX_MESSAGE_FETCH = 1000;
export const MAX_CACHED_CONVERSATIONS = 20;
export const MAX_MESSAGES_PER_ENTRY = 200;

interface CachedConversationEntry {
  messages: Message[];
  hasOlderMessages: boolean;
}

interface InternalCachedConversationEntry extends CachedConversationEntry {
  contentKeys: Set<string>;
}

export class ConversationMessageCache {
  private readonly cache = new Map<string, InternalCachedConversationEntry>();

  private normalizeEntry(entry: CachedConversationEntry): InternalCachedConversationEntry {
    let messages = entry.messages;
    let hasOlderMessages = entry.hasOlderMessages;

    if (messages.length > MAX_MESSAGES_PER_ENTRY) {
      messages = [...messages]
        .sort((a, b) => b.received_at - a.received_at)
        .slice(0, MAX_MESSAGES_PER_ENTRY);
      hasOlderMessages = true;
    }

    return {
      messages,
      hasOlderMessages,
      contentKeys: new Set(messages.map((message) => getMessageContentKey(message))),
    };
  }

  get(id: string): CachedConversationEntry | undefined {
    const entry = this.cache.get(id);
    if (!entry) return undefined;
    this.cache.delete(id);
    this.cache.set(id, entry);
    return {
      messages: entry.messages,
      hasOlderMessages: entry.hasOlderMessages,
    };
  }

  set(id: string, entry: CachedConversationEntry): void {
    const internalEntry = this.normalizeEntry(entry);
    this.cache.delete(id);
    this.cache.set(id, internalEntry);
    if (this.cache.size > MAX_CACHED_CONVERSATIONS) {
      const lruKey = this.cache.keys().next().value as string;
      this.cache.delete(lruKey);
    }
  }

  addMessage(id: string, msg: Message): boolean {
    const entry = this.cache.get(id);
    const contentKey = getMessageContentKey(msg);
    if (!entry) {
      this.cache.set(id, {
        messages: [msg],
        hasOlderMessages: true,
        contentKeys: new Set([contentKey]),
      });
      if (this.cache.size > MAX_CACHED_CONVERSATIONS) {
        const lruKey = this.cache.keys().next().value as string;
        this.cache.delete(lruKey);
      }
      return true;
    }
    if (entry.contentKeys.has(contentKey)) return false;
    if (entry.messages.some((message) => message.id === msg.id)) return false;
    const nextEntry = this.normalizeEntry({
      messages: [...entry.messages, msg],
      hasOlderMessages: entry.hasOlderMessages,
    });
    this.cache.delete(id);
    this.cache.set(id, nextEntry);
    return true;
  }

  updateAck(
    messageId: number,
    ackCount: number,
    paths?: MessagePath[],
    packetId?: number | null
  ): void {
    for (const entry of this.cache.values()) {
      const index = entry.messages.findIndex((message) => message.id === messageId);
      if (index < 0) continue;
      const current = entry.messages[index];
      const updated = [...entry.messages];
      updated[index] = {
        ...current,
        acked: Math.max(current.acked, ackCount),
        ...(paths !== undefined && paths.length >= (current.paths?.length ?? 0) && { paths }),
        ...(packetId !== undefined && { packet_id: packetId }),
      };
      entry.messages = updated;
      return;
    }
  }

  remove(id: string): void {
    this.cache.delete(id);
  }

  /** Drop one message (deleted on the server) from whichever conversation holds it. */
  removeMessage(messageId: number): void {
    for (const [id, entry] of this.cache) {
      if (!entry.messages.some((message) => message.id === messageId)) continue;
      // Keep its content key: a late echo of the deleted message must not
      // bring it back.
      entry.messages = entry.messages.filter((message) => message.id !== messageId);
      this.cache.set(id, entry);
      return;
    }
  }

  rename(oldId: string, newId: string): void {
    if (oldId === newId) return;
    const oldEntry = this.cache.get(oldId);
    if (!oldEntry) return;

    const newEntry = this.cache.get(newId);
    if (!newEntry) {
      this.cache.delete(oldId);
      this.cache.set(newId, oldEntry);
      return;
    }

    const mergedMessages = [...newEntry.messages];
    const seenIds = new Set(mergedMessages.map((message) => message.id));
    for (const message of oldEntry.messages) {
      if (!seenIds.has(message.id)) {
        mergedMessages.push(message);
        seenIds.add(message.id);
      }
    }

    this.cache.delete(oldId);
    this.cache.set(
      newId,
      this.normalizeEntry({
        messages: mergedMessages,
        hasOlderMessages: newEntry.hasOlderMessages || oldEntry.hasOlderMessages,
      })
    );
  }

  clear(): void {
    this.cache.clear();
  }
}

const isBefore = (a: Message, b: Message) =>
  a.received_at < b.received_at || (a.received_at === b.received_at && a.id < b.id);

/**
 * Own messages among `known` (loaded when the page was requested) that the
 * newest page should hold but does not: deleted while this browser was away.
 */
function withoutDeleted(
  current: Message[],
  fetched: Message[],
  known: ReadonlySet<number>
): Message[] {
  const fetchedIds = new Set(fetched.map((message) => message.id));
  const oldest =
    fetched.length >= MESSAGE_PAGE_SIZE
      ? fetched.reduce((acc, message) => (isBefore(message, acc) ? message : acc))
      : null;
  return current.filter(
    (message) =>
      !message.outgoing ||
      !known.has(message.id) ||
      fetchedIds.has(message.id) ||
      (oldest !== null && isBefore(message, oldest))
  );
}

export function reconcileConversationMessages(
  loaded: Message[],
  fetched: Message[],
  known?: ReadonlySet<number>
): Message[] | null {
  const current = known ? withoutDeleted(loaded, fetched, known) : loaded;
  const currentById = new Map<
    number,
    { acked: number; pathsLen: number; text: string; packetId: number | null | undefined }
  >();
  for (const message of current) {
    currentById.set(message.id, {
      acked: message.acked,
      pathsLen: message.paths?.length ?? 0,
      text: message.text,
      packetId: message.packet_id,
    });
  }

  let needsUpdate = false;
  for (const message of fetched) {
    const currentMessage = currentById.get(message.id);
    if (
      !currentMessage ||
      currentMessage.acked !== message.acked ||
      currentMessage.pathsLen !== (message.paths?.length ?? 0) ||
      currentMessage.text !== message.text ||
      currentMessage.packetId !== message.packet_id
    ) {
      needsUpdate = true;
      break;
    }
  }
  if (!needsUpdate) return current.length === loaded.length ? null : current;

  const fetchedIds = new Set(fetched.map((message) => message.id));
  let olderMessages = current.filter((message) => !fetchedIds.has(message.id));
  // A full page that does not reach back to what is loaded leaves messages
  // missing in between. Keep only what follows it; scrolling up loads the rest.
  if (fetched.length >= MESSAGE_PAGE_SIZE) {
    const oldest = fetched.reduce((acc, message) => (isBefore(message, acc) ? message : acc));
    if (!currentById.has(oldest.id)) {
      olderMessages = olderMessages.filter((message) => !isBefore(message, oldest));
    }
  }
  return [...fetched, ...olderMessages];
}

export const conversationMessageCache = new ConversationMessageCache();

interface PendingAckUpdate {
  ackCount: number;
  paths?: MessagePath[];
  packetId?: number | null;
}

export function mergePendingAck(
  existing: PendingAckUpdate | undefined,
  ackCount: number,
  paths?: MessagePath[],
  packetId?: number | null
): PendingAckUpdate {
  if (!existing) {
    return {
      ackCount,
      ...(paths !== undefined && { paths }),
      ...(packetId !== undefined && { packetId }),
    };
  }

  if (ackCount > existing.ackCount) {
    return {
      ackCount,
      ...(paths !== undefined && { paths }),
      ...(paths === undefined && existing.paths !== undefined && { paths: existing.paths }),
      ...(packetId !== undefined && { packetId }),
      ...(packetId === undefined &&
        existing.packetId !== undefined && { packetId: existing.packetId }),
    };
  }

  if (ackCount < existing.ackCount) {
    return existing;
  }

  const packetIdChanged = packetId !== undefined && packetId !== existing.packetId;

  if (paths === undefined) {
    if (!packetIdChanged) {
      return existing;
    }
    return {
      ...existing,
      packetId,
    };
  }

  const existingPathCount = existing.paths?.length ?? -1;
  if (paths.length >= existingPathCount) {
    return { ackCount, paths, ...(packetId !== undefined && { packetId }) };
  }

  if (!packetIdChanged) {
    return existing;
  }

  return {
    ...existing,
    packetId,
  };
}

interface UseConversationMessagesResult {
  messages: Message[];
  messagesLoading: boolean;
  loadingOlder: boolean;
  hasOlderMessages: boolean;
  hasNewerMessages: boolean;
  loadingNewer: boolean;
  fetchOlderMessages: () => Promise<void>;
  fetchNewerMessages: () => Promise<void>;
  jumpToBottom: () => void;
  reloadCurrentConversation: () => void;
  observeMessage: (msg: Message) => { added: boolean; activeConversation: boolean };
  receiveMessageAck: (
    messageId: number,
    ackCount: number,
    paths?: MessagePath[],
    packetId?: number | null
  ) => void;
  reconcileOnReconnect: () => void;
  renameConversationMessages: (oldId: string, newId: string) => void;
  removeConversationMessages: (conversationId: string) => void;
  /** Remove one message that was deleted (here or in another tab). */
  removeMessage: (messageId: number) => void;
  applyBlockListChange: (
    blockedKeys: string[],
    blockedNames: string[],
    contacts: readonly Contact[],
    refetchUnblocked: boolean
  ) => void;
}

function isMessageConversation(conversation: Conversation | null): conversation is Conversation {
  return (
    !!conversation &&
    !['raw', 'map', 'visualizer', 'search', 'mentions', 'saved', 'trace'].includes(
      conversation.type
    )
  );
}

function isActiveConversationMessage(
  activeConversation: Conversation | null,
  msg: Message
): boolean {
  if (!activeConversation) return false;
  if (msg.type === 'CHAN' && activeConversation.type === 'channel') {
    return msg.conversation_key === activeConversation.id;
  }
  if (msg.type === 'PRIV' && activeConversation.type === 'contact') {
    return msg.conversation_key === activeConversation.id;
  }
  return false;
}

function appendUniqueMessages(current: Message[], incoming: Message[]): Message[] {
  if (incoming.length === 0) return current;

  const seenIds = new Set(current.map((msg) => msg.id));
  const seenContent = new Set(current.map((msg) => getMessageContentKey(msg)));
  const additions: Message[] = [];

  for (const msg of incoming) {
    const contentKey = getMessageContentKey(msg);
    if (seenIds.has(msg.id) || seenContent.has(contentKey)) {
      continue;
    }
    seenIds.add(msg.id);
    seenContent.add(contentKey);
    additions.push(msg);
  }

  if (additions.length === 0) {
    return current;
  }

  return [...current, ...additions];
}

export function useConversationMessages(
  activeConversation: Conversation | null,
  targetMessageId?: number | null
): UseConversationMessagesResult {
  // Track seen message content for deduplication
  const seenMessageContent = useRef<Set<string>>(new Set());

  // ACK events can arrive before the corresponding message event/response.
  // Buffer latest ACK state by message_id and apply when the message arrives.
  const pendingAcksRef = useRef<Map<number, PendingAckUpdate>>(new Map());

  const setPendingAck = useCallback(
    (messageId: number, ackCount: number, paths?: MessagePath[], packetId?: number | null) => {
      const existing = pendingAcksRef.current.get(messageId);
      const merged = mergePendingAck(existing, ackCount, paths, packetId);

      // Update insertion order so most recent updates remain in the buffer longest.
      pendingAcksRef.current.delete(messageId);
      pendingAcksRef.current.set(messageId, merged);

      if (pendingAcksRef.current.size > MAX_PENDING_ACKS) {
        const oldestMessageId = pendingAcksRef.current.keys().next().value as number | undefined;
        if (oldestMessageId !== undefined) {
          pendingAcksRef.current.delete(oldestMessageId);
        }
      }
    },
    []
  );

  const applyPendingAck = useCallback((msg: Message): Message => {
    const pending = pendingAcksRef.current.get(msg.id);
    if (!pending) return msg;

    pendingAcksRef.current.delete(msg.id);

    return {
      ...msg,
      acked: Math.max(msg.acked, pending.ackCount),
      ...(pending.paths !== undefined && { paths: pending.paths }),
      ...(pending.packetId !== undefined && { packet_id: pending.packetId }),
    };
  }, []);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [hasNewerMessages, setHasNewerMessages] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const olderAbortControllerRef = useRef<AbortController | null>(null);
  const newerAbortControllerRef = useRef<AbortController | null>(null);
  const fetchingConversationIdRef = useRef<string | null>(null);
  const activeConversationRef = useRef(activeConversation);
  activeConversationRef.current = activeConversation;
  const latestReconcileRequestIdRef = useRef(0);
  const pendingReconnectReconcileRef = useRef(false);
  const messagesRef = useRef<Message[]>([]);
  const loadingOlderRef = useRef(false);
  // The list a finished load-older paged back from. The page's rows reach
  // messagesRef only once React commits them, so until messagesRef moves on, a
  // scroll event would see the same oldest message and request the same page.
  const olderFetchedFromRef = useRef<Message[] | null>(null);
  const loadingNewerRef = useRef(false);
  // Messages for the open conversation that came in while a newer page was
  // loading. If that page turns out to be the last one, they belong after it.
  const liveDuringNewerRef = useRef<Message[]>([]);
  const hasOlderMessagesRef = useRef(false);
  const hasNewerMessagesRef = useRef(false);
  const prevConversationIdRef = useRef<string | null>(null);
  const prevReloadVersionRef = useRef(0);
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    loadingOlderRef.current = loadingOlder;
  }, [loadingOlder]);

  useEffect(() => {
    loadingNewerRef.current = loadingNewer;
  }, [loadingNewer]);

  useEffect(() => {
    hasOlderMessagesRef.current = hasOlderMessages;
  }, [hasOlderMessages]);

  useEffect(() => {
    hasNewerMessagesRef.current = hasNewerMessages;
  }, [hasNewerMessages]);

  const syncSeenContent = useCallback(
    (nextMessages: Message[]) => {
      seenMessageContent.current.clear();
      for (const msg of nextMessages) {
        seenMessageContent.current.add(getMessageContentKey(msg));
      }
    },
    [seenMessageContent]
  );

  const fetchLatestMessages = useCallback(
    async (showLoading = false, signal?: AbortSignal) => {
      if (!isMessageConversation(activeConversation)) {
        setMessages([]);
        setHasOlderMessages(false);
        return;
      }

      const conversationId = activeConversation.id;
      pendingReconnectReconcileRef.current = false;

      if (showLoading) {
        setMessagesLoading(true);
        setMessages([]);
      }

      try {
        const fetchLatest = () =>
          api.getMessages(
            {
              type: activeConversation.type === 'channel' ? 'CHAN' : 'PRIV',
              conversation_key: activeConversation.id,
              limit: MESSAGE_PAGE_SIZE,
            },
            signal
          );
        const prefetched = takePrefetchedMessages(conversationId);
        const data = await (prefetched ? prefetched.catch(fetchLatest) : fetchLatest());

        if (fetchingConversationIdRef.current !== conversationId) {
          return;
        }

        const messagesWithPendingAck = data.map((msg) => applyPendingAck(msg));
        const merged = reconcileConversationMessages(messagesRef.current, messagesWithPendingAck);
        const nextMessages = merged ?? messagesRef.current;
        if (merged) {
          setMessages(merged);
        }
        syncSeenContent(nextMessages);
        setHasOlderMessages(messagesWithPendingAck.length >= MESSAGE_PAGE_SIZE);
      } catch (err) {
        if (isAbortError(err)) {
          return;
        }
        console.error('Failed to fetch messages:', err);
        toast.error('Failed to load messages', {
          description: err instanceof Error ? err.message : 'Check your connection',
        });
      } finally {
        // Not for a load that another conversation or a reload replaced.
        if (
          showLoading &&
          !signal?.aborted &&
          fetchingConversationIdRef.current === conversationId
        ) {
          setMessagesLoading(false);
        }
      }
    },
    [activeConversation, applyPendingAck, syncSeenContent]
  );

  const reconcileFromBackend = useCallback(
    (
      conversation: Conversation,
      signal: AbortSignal,
      requestId: number,
      loaded: Message[] = messagesRef.current
    ) => {
      const conversationId = conversation.id;
      const known = new Set(loaded.map((message) => message.id));
      api
        .getMessages(
          {
            type: conversation.type === 'channel' ? 'CHAN' : 'PRIV',
            conversation_key: conversationId,
            limit: MESSAGE_PAGE_SIZE,
          },
          signal
        )
        .then((data) => {
          if (fetchingConversationIdRef.current !== conversationId) return;
          if (latestReconcileRequestIdRef.current !== requestId) return;

          const dataWithPendingAck = data.map((msg) => applyPendingAck(msg));
          setHasOlderMessages(dataWithPendingAck.length >= MESSAGE_PAGE_SIZE);
          // A copy saved for offline reading can be older than what is loaded.
          const merged = reconcileConversationMessages(
            messagesRef.current,
            dataWithPendingAck,
            isOffline() ? undefined : known
          );
          if (!merged) return;

          setMessages(merged);
          syncSeenContent(merged);
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          console.debug('Background reconciliation failed:', err);
        });
    },
    [applyPendingAck, syncSeenContent]
  );

  const fetchOlderMessages = useCallback(async () => {
    if (
      !isMessageConversation(activeConversation) ||
      loadingOlderRef.current ||
      !hasOlderMessagesRef.current ||
      olderFetchedFromRef.current === messagesRef.current
    ) {
      return;
    }

    const conversationId = activeConversation.id;
    const fetchedFrom = messagesRef.current;
    const oldestMessage = messagesRef.current.reduce(
      (oldest, msg) => {
        if (!oldest) return msg;
        if (msg.received_at < oldest.received_at) return msg;
        if (msg.received_at === oldest.received_at && msg.id < oldest.id) return msg;
        return oldest;
      },
      null as Message | null
    );
    if (!oldestMessage) return;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const controller = new AbortController();
    olderAbortControllerRef.current = controller;
    try {
      const data = await api.getMessages(
        {
          type: activeConversation.type === 'channel' ? 'CHAN' : 'PRIV',
          conversation_key: conversationId,
          limit: MESSAGE_PAGE_SIZE,
          before: oldestMessage.received_at,
          before_id: oldestMessage.id,
        },
        controller.signal
      );

      if (controller.signal.aborted || fetchingConversationIdRef.current !== conversationId) return;

      olderFetchedFromRef.current = fetchedFrom;
      const dataWithPendingAck = data.map((msg) => applyPendingAck(msg));

      if (dataWithPendingAck.length > 0) {
        let nextMessages: Message[] | null = null;
        setMessages((prev) => {
          const merged = appendUniqueMessages(prev, dataWithPendingAck);
          if (merged !== prev) {
            nextMessages = merged;
          }
          return merged;
        });
        if (nextMessages) {
          messagesRef.current = nextMessages;
          syncSeenContent(nextMessages);
        }
      }
      setHasOlderMessages(dataWithPendingAck.length >= MESSAGE_PAGE_SIZE);
    } catch (err) {
      if (isAbortError(err)) {
        return;
      }
      console.error('Failed to fetch older messages:', err);
      toast.error('Failed to load older messages', {
        description: err instanceof Error ? err.message : 'Check your connection',
      });
    } finally {
      if (olderAbortControllerRef.current === controller) {
        olderAbortControllerRef.current = null;
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [activeConversation, applyPendingAck, syncSeenContent]);

  const fetchNewerMessages = useCallback(async () => {
    if (
      !isMessageConversation(activeConversation) ||
      loadingNewerRef.current ||
      !hasNewerMessagesRef.current
    ) {
      return;
    }

    const conversationId = activeConversation.id;
    const newestMessage = messagesRef.current.reduce(
      (newest, msg) => {
        if (!newest) return msg;
        if (msg.received_at > newest.received_at) return msg;
        if (msg.received_at === newest.received_at && msg.id > newest.id) return msg;
        return newest;
      },
      null as Message | null
    );
    if (!newestMessage) return;

    loadingNewerRef.current = true;
    liveDuringNewerRef.current = [];
    setLoadingNewer(true);
    const controller = new AbortController();
    newerAbortControllerRef.current = controller;
    try {
      const data = await api.getMessages(
        {
          type: activeConversation.type === 'channel' ? 'CHAN' : 'PRIV',
          conversation_key: conversationId,
          limit: MESSAGE_PAGE_SIZE,
          after: newestMessage.received_at,
          after_id: newestMessage.id,
        },
        controller.signal
      );

      if (controller.signal.aborted || fetchingConversationIdRef.current !== conversationId) return;

      const stillHasNewerMessages = data.length >= MESSAGE_PAGE_SIZE;
      // After a full page, the next one brings them.
      const live = stillHasNewerMessages ? [] : liveDuringNewerRef.current;
      const newMessages = appendUniqueMessages(data, live)
        .map((msg) => applyPendingAck(msg))
        .filter((msg) => !seenMessageContent.current.has(getMessageContentKey(msg)));

      if (newMessages.length > 0) {
        setMessages((prev) => [...prev, ...newMessages]);
        for (const msg of newMessages) {
          seenMessageContent.current.add(getMessageContentKey(msg));
        }
      }
      // Right away: a message arriving before the next render is appended.
      hasNewerMessagesRef.current = stillHasNewerMessages;
      setHasNewerMessages(stillHasNewerMessages);
      if (!stillHasNewerMessages && pendingReconnectReconcileRef.current) {
        pendingReconnectReconcileRef.current = false;
        const requestId = latestReconcileRequestIdRef.current + 1;
        latestReconcileRequestIdRef.current = requestId;
        const reconcileController = new AbortController();
        reconcileFromBackend(activeConversation, reconcileController.signal, requestId);
      }
    } catch (err) {
      if (isAbortError(err)) {
        return;
      }
      console.error('Failed to fetch newer messages:', err);
      toast.error('Failed to load newer messages', {
        description: err instanceof Error ? err.message : 'Check your connection',
      });
    } finally {
      if (newerAbortControllerRef.current === controller) {
        newerAbortControllerRef.current = null;
        loadingNewerRef.current = false;
        setLoadingNewer(false);
      }
    }
  }, [activeConversation, applyPendingAck, reconcileFromBackend]);

  const jumpToBottom = useCallback(() => {
    if (!activeConversation) return;
    // A page still on its way belongs to the list being replaced. Landing later,
    // it would leave a gap and could mark newer messages as still missing.
    olderAbortControllerRef.current?.abort();
    olderAbortControllerRef.current = null;
    loadingOlderRef.current = false;
    setLoadingOlder(false);
    newerAbortControllerRef.current?.abort();
    newerAbortControllerRef.current = null;
    loadingNewerRef.current = false;
    setLoadingNewer(false);
    setHasNewerMessages(false);
    conversationMessageCache.remove(activeConversation.id);
    void fetchLatestMessages(true);
  }, [activeConversation, fetchLatestMessages]);

  const reloadCurrentConversation = useCallback(() => {
    if (!isMessageConversation(activeConversation)) return;
    setHasNewerMessages(false);
    conversationMessageCache.remove(activeConversation.id);
    setReloadVersion((current) => current + 1);
  }, [activeConversation]);

  const reconcileOnReconnect = useCallback(() => {
    // Read the current conversation from the ref rather than closing over
    // activeConversation, so that a conversation switch during WS reconnect
    // targets the right conversation instead of a stale capture.
    const current = activeConversationRef.current;
    if (!isMessageConversation(current)) return;

    if (hasNewerMessagesRef.current) {
      pendingReconnectReconcileRef.current = true;
      return;
    }

    pendingReconnectReconcileRef.current = false;
    const controller = new AbortController();
    const requestId = latestReconcileRequestIdRef.current + 1;
    latestReconcileRequestIdRef.current = requestId;
    reconcileFromBackend(current, controller.signal, requestId);
  }, [reconcileFromBackend]);

  useEffect(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    if (olderAbortControllerRef.current) {
      olderAbortControllerRef.current.abort();
      olderAbortControllerRef.current = null;
    }
    if (newerAbortControllerRef.current) {
      newerAbortControllerRef.current.abort();
      newerAbortControllerRef.current = null;
    }

    const prevId = prevConversationIdRef.current;
    const newId = activeConversation?.id ?? null;
    const conversationChanged = prevId !== newId;
    const reloadRequested = prevReloadVersionRef.current !== reloadVersion;
    fetchingConversationIdRef.current = newId;
    prevConversationIdRef.current = newId;
    prevReloadVersionRef.current = reloadVersion;
    latestReconcileRequestIdRef.current = 0;
    pendingReconnectReconcileRef.current = false;

    // Preserve around-loaded context on the same conversation when search clears targetMessageId.
    if (!conversationChanged && !targetMessageId && !reloadRequested) {
      return;
    }

    setLoadingOlder(false);
    loadingOlderRef.current = false;
    olderFetchedFromRef.current = null;
    setLoadingNewer(false);
    loadingNewerRef.current = false;
    if (conversationChanged) {
      setHasNewerMessages(false);
    }

    if (
      conversationChanged &&
      prevId &&
      messagesRef.current.length > 0 &&
      !hasNewerMessagesRef.current
    ) {
      conversationMessageCache.set(prevId, {
        messages: messagesRef.current,
        hasOlderMessages: hasOlderMessagesRef.current,
      });
    }

    if (!isMessageConversation(activeConversation)) {
      setMessages([]);
      setMessagesLoading(false);
      setHasOlderMessages(false);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (targetMessageId) {
      setMessagesLoading(true);
      setMessages([]);
      const msgType = activeConversation.type === 'channel' ? 'CHAN' : 'PRIV';
      void api
        .getMessagesAround(
          targetMessageId,
          msgType as 'PRIV' | 'CHAN',
          activeConversation.id,
          controller.signal
        )
        .then((response) => {
          if (fetchingConversationIdRef.current !== activeConversation.id) return;
          const withAcks = response.messages.map((msg) => applyPendingAck(msg));
          setMessages(withAcks);
          syncSeenContent(withAcks);
          setHasOlderMessages(response.has_older);
          setHasNewerMessages(response.has_newer);
        })
        .catch((err) => {
          if (isAbortError(err)) return;
          console.error('Failed to fetch messages around target:', err);
          toast.error('Failed to jump to message');
        })
        .finally(() => {
          if (!controller.signal.aborted) setMessagesLoading(false);
        });
    } else {
      const cached = conversationMessageCache.get(activeConversation.id);
      if (cached) {
        setMessages(cached.messages);
        seenMessageContent.current = new Set(
          cached.messages.map((message) => getMessageContentKey(message))
        );
        setHasOlderMessages(cached.hasOlderMessages);
        setMessagesLoading(false);
        const requestId = latestReconcileRequestIdRef.current + 1;
        latestReconcileRequestIdRef.current = requestId;
        reconcileFromBackend(activeConversation, controller.signal, requestId, cached.messages);
      } else {
        void fetchLatestMessages(true, controller.signal);
      }
    }

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversation?.id, activeConversation?.type, targetMessageId, reloadVersion]);

  // Add a message to the active conversation if it is new.
  const appendActiveMessageIfNew = useCallback(
    (msg: Message): boolean => {
      const msgWithPendingAck = applyPendingAck(msg);
      const contentKey = getMessageContentKey(msgWithPendingAck);
      if (seenMessageContent.current.has(contentKey)) {
        console.debug('Duplicate message content ignored:', contentKey.slice(0, 50));
        return false;
      }
      seenMessageContent.current.add(contentKey);

      // Limit set size to prevent memory issues — rebuild from current messages
      // so visible messages always remain in the dedup set (insertion-order slicing
      // could evict keys for still-displayed messages, allowing echo duplicates).
      if (seenMessageContent.current.size > 1000) {
        seenMessageContent.current = new Set(
          messagesRef.current.map((m) => getMessageContentKey(m))
        );
        // Re-add the just-inserted key in case it's a new message not yet in state
        seenMessageContent.current.add(contentKey);
      }

      setMessages((prev) => {
        if (prev.some((m) => m.id === msgWithPendingAck.id)) {
          return prev;
        }
        return [...prev, msgWithPendingAck];
      });

      return true;
    },
    [applyPendingAck, messagesRef, setMessages]
  );

  // Update a message's ack count and paths
  const updateMessageAck = useCallback(
    (messageId: number, ackCount: number, paths?: MessagePath[], packetId?: number | null) => {
      const hasMessageLoaded = messagesRef.current.some((m) => m.id === messageId);
      if (!hasMessageLoaded) {
        setPendingAck(messageId, ackCount, paths, packetId);
        return;
      }

      // Message is loaded now, so any prior pending ACK for it is stale.
      pendingAcksRef.current.delete(messageId);

      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === messageId);
        if (idx >= 0) {
          const current = prev[idx];
          const nextAck = Math.max(current.acked, ackCount);
          const nextPaths =
            paths !== undefined && paths.length >= (current.paths?.length ?? 0)
              ? paths
              : current.paths;

          const updated = [...prev];
          updated[idx] = {
            ...current,
            acked: nextAck,
            ...(paths !== undefined && { paths: nextPaths }),
            ...(packetId !== undefined && { packet_id: packetId }),
          };
          return updated;
        }
        setPendingAck(messageId, ackCount, paths, packetId);
        return prev;
      });
    },
    [messagesRef, setMessages, setPendingAck]
  );

  const receiveMessageAck = useCallback(
    (messageId: number, ackCount: number, paths?: MessagePath[], packetId?: number | null) => {
      updateMessageAck(messageId, ackCount, paths, packetId);
      conversationMessageCache.updateAck(messageId, ackCount, paths, packetId);
    },
    [updateMessageAck]
  );

  const observeMessage = useCallback(
    (msg: Message): { added: boolean; activeConversation: boolean } => {
      if (isActiveConversationMessage(activeConversation, msg)) {
        if (hasNewerMessagesRef.current) {
          // Any buffered ACK stays buffered until the message is loaded.
          if (!loadingNewerRef.current) return { added: false, activeConversation: true };
          const contentKey = getMessageContentKey(msg);
          const isNew =
            !seenMessageContent.current.has(contentKey) &&
            !liveDuringNewerRef.current.some((m) => getMessageContentKey(m) === contentKey);
          if (isNew) liveDuringNewerRef.current.push(msg);
          return { added: isNew, activeConversation: true };
        }

        return { added: appendActiveMessageIfNew(msg), activeConversation: true };
      }

      const msgWithPendingAck = applyPendingAck(msg);

      return {
        added: conversationMessageCache.addMessage(
          msgWithPendingAck.conversation_key,
          msgWithPendingAck
        ),
        activeConversation: false,
      };
    },
    [activeConversation, appendActiveMessageIfNew, applyPendingAck, hasNewerMessagesRef]
  );

  const renameConversationMessages = useCallback((oldId: string, newId: string) => {
    conversationMessageCache.rename(oldId, newId);
  }, []);

  const removeConversationMessages = useCallback((conversationId: string) => {
    conversationMessageCache.remove(conversationId);
  }, []);

  // The message's content key stays in seenMessageContent on purpose, so a late
  // echo of a deleted message is not shown again.
  const removeMessage = useCallback(
    (messageId: number) => {
      liveDuringNewerRef.current = liveDuringNewerRef.current.filter((m) => m.id !== messageId);
      setMessages((prev) =>
        prev.some((m) => m.id === messageId) ? prev.filter((m) => m.id !== messageId) : prev
      );
      conversationMessageCache.removeMessage(messageId);
    },
    [setMessages]
  );

  /**
   * Apply a block-list change without reloading the open conversation, so the
   * reader keeps their place. Blocked rows are filtered out in place. After an
   * unblock (`refetchUnblocked`), the loaded window is fetched again in the
   * background and the returning rows are merged in by id. Other conversations'
   * cache entries are dropped; they reload when opened.
   */
  const applyBlockListChange = useCallback(
    (
      blockedKeys: string[],
      blockedNames: string[],
      contacts: readonly Contact[],
      refetchUnblocked: boolean
    ) => {
      conversationMessageCache.clear();
      const conversation = activeConversationRef.current;
      if (!isMessageConversation(conversation)) return;

      liveDuringNewerRef.current = liveDuringNewerRef.current.filter(
        (msg) => !isMessageBlocked(msg, blockedKeys, blockedNames, contacts)
      );
      const visible = messagesRef.current.filter(
        (msg) => !isMessageBlocked(msg, blockedKeys, blockedNames, contacts)
      );
      if (visible.length !== messagesRef.current.length) {
        messagesRef.current = visible;
        setMessages(visible);
        syncSeenContent(visible);
      }
      if (!refetchUnblocked || visible.length === 0) return;

      const conversationId = conversation.id;
      const before = (a: Message, b: Message) =>
        a.received_at < b.received_at || (a.received_at === b.received_at && a.id < b.id);
      const oldest = visible.reduce((acc, msg) => (before(msg, acc) ? msg : acc));
      const newest = visible.reduce((acc, msg) => (before(acc, msg) ? msg : acc));
      // ponytail: one request of up to 1000 rows from the oldest loaded message;
      // a window larger than that misses its newest unblocked rows until reload.
      api
        .getMessages({
          type: conversation.type === 'channel' ? 'CHAN' : 'PRIV',
          conversation_key: conversationId,
          limit: MAX_MESSAGE_FETCH,
          after: oldest.received_at,
          after_id: oldest.id,
        })
        .then((data) => {
          if (fetchingConversationIdRef.current !== conversationId) return;
          // In jump mode, rows past the loaded window belong to load-newer.
          const inWindow = hasNewerMessagesRef.current
            ? data.filter((msg) => !before(newest, msg))
            : data;
          const merged = appendUniqueMessages(
            messagesRef.current,
            inWindow.map((msg) => applyPendingAck(msg))
          );
          if (merged === messagesRef.current) return;
          messagesRef.current = merged;
          setMessages(merged);
          syncSeenContent(merged);
        })
        .catch((err) => {
          console.debug('Refetch after unblock failed:', err);
        });
    },
    [applyPendingAck, syncSeenContent]
  );

  return {
    messages,
    messagesLoading,
    loadingOlder,
    hasOlderMessages,
    hasNewerMessages,
    loadingNewer,
    fetchOlderMessages,
    fetchNewerMessages,
    jumpToBottom,
    reloadCurrentConversation,
    observeMessage,
    receiveMessageAck,
    removeMessage,
    reconcileOnReconnect,
    renameConversationMessages,
    removeConversationMessages,
    applyBlockListChange,
  };
}
