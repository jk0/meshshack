import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isAbortError } from '../api';
import type { Channel, Contact, Message } from '../types';
import { getStateKey } from '../utils/conversationState';
import { ListSkeleton } from './LoadingSkeletons';
import { getMessageConversationName, MessageResultRow } from './MessageResultRow';
import type { SearchNavigateTarget } from './SearchView';
import { Button } from './ui/button';

const PAGE_SIZE = 50;

export interface MentionsViewProps {
  contacts: Contact[];
  channels: Channel[];
  myName: string | null;
  /** stateKey -> conversation still has an unread mention */
  mentions: Record<string, boolean>;
  lastReadAts: Record<string, number | null>;
  /** Bumps when a new mention arrives, to refetch. */
  refreshNonce: number;
  onNavigateToMessage: (target: SearchNavigateTarget) => void;
}

export function MentionsView({
  contacts,
  channels,
  myName,
  mentions,
  lastReadAts,
  refreshNonce,
  onNavigateToMessage,
}: MentionsViewProps) {
  const [results, setResults] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  // The page that could not be loaded, for "Try again".
  const [failedOffset, setFailedOffset] = useState<number | null>(null);
  const failed = failedOffset !== null;
  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback((offset: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setFailedOffset(null);
    api
      .getMessages({ mentions: true, limit: PAGE_SIZE, offset }, controller.signal)
      .then((data) => {
        setResults((prev) => {
          if (offset === 0) return data;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...data.filter((m) => !seen.has(m.id))];
        });
        setHasMore(data.length >= PAGE_SIZE);
      })
      .catch((err) => {
        if (isAbortError(err)) return;
        console.error('Failed to load mentions:', err);
        setFailedOffset(offset);
      })
      .finally(() => {
        if (abortRef.current === controller) setLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchPage(0);
  }, [fetchPage, refreshNonce, myName]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const getConversationName = (msg: Message) => getMessageConversationName(msg, contacts, channels);

  // Unread until the conversation is opened: the mention flag clears locally
  // on open, and last_read_at covers mentions older than the last visit.
  const isUnread = (msg: Message): boolean => {
    const key = getStateKey(msg.type === 'CHAN' ? 'channel' : 'contact', msg.conversation_key);
    return !!mentions[key] && msg.received_at > (lastReadAts[key] ?? 0);
  };

  const open = (msg: Message) =>
    onNavigateToMessage({
      id: msg.id,
      type: msg.type,
      conversation_key: msg.conversation_key,
      conversation_name: getConversationName(msg),
    });

  const token = myName ? `@[${myName}]` : null;
  const unreadCount = results.filter(isUnread).length;

  return (
    <div className="flex flex-col h-full min-h-0">
      <h2 className="flex items-center gap-2 px-4 py-2.5 border-b border-border font-semibold text-base">
        Mentions
        {unreadCount > 0 && (
          <span className="text-[0.625rem] font-medium px-1.5 py-0.5 rounded-full bg-badge-mention text-badge-mention-foreground">
            {unreadCount} new
          </span>
        )}
      </h2>

      <div className="flex-1 overflow-y-auto">
        {loading && results.length === 0 && <ListSkeleton label="Loading mentions..." />}

        {failed && (
          <div className="p-8 text-center text-sm text-muted-foreground" role="alert">
            <p>Could not load mentions.</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => fetchPage(failedOffset ?? 0)}
            >
              Try again
            </Button>
          </div>
        )}

        {!loading && !failed && results.length === 0 && (
          <div className="p-8 text-center text-muted-foreground text-sm">
            <p>No mentions yet.</p>
            <p className="mt-2 text-xs">
              Messages that mention you{token ? ` (${token})` : ''} in channels and rooms show up
              here, newest first.
            </p>
          </div>
        )}

        {results.map((msg) => {
          const unread = isUnread(msg);
          const conversationName = getConversationName(msg);
          return (
            <MessageResultRow
              key={msg.id}
              message={msg}
              conversationName={conversationName}
              myName={myName}
              label={`${unread ? 'Unread mention' : 'Mention'} in ${conversationName}`}
              highlighted={unread}
              onOpen={() => open(msg)}
            />
          );
        })}

        {loading && results.length > 0 && (
          <div className="p-4 text-center text-muted-foreground text-sm" role="status">
            Loading...
          </div>
        )}

        {hasMore && !loading && !failed && (
          <div className="p-4 text-center">
            <Button variant="outline" size="sm" onClick={() => fetchPage(results.length)}>
              Load older mentions
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
