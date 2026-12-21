import { useCallback, useEffect, useRef, useState } from 'react';
import { BookmarkX } from 'lucide-react';

import { api, isAbortError } from '../api';
import { saveMessage, useSavedMessageIds } from '../stores/savedMessagesStore';
import type { Channel, Contact, Message } from '../types';
import { ListSkeleton } from './LoadingSkeletons';
import { getMessageConversationName, MessageResultRow } from './MessageResultRow';
import type { SearchNavigateTarget } from './SearchView';
import { Button } from './ui/button';

const PAGE_SIZE = 50;

/** Messages the user saved, the one saved last first. */
export function SavedView({
  contacts,
  channels,
  myName,
  onNavigateToMessage,
}: {
  contacts: Contact[];
  channels: Channel[];
  myName: string | null;
  onNavigateToMessage: (target: SearchNavigateTarget) => void;
}) {
  const savedIds = useSavedMessageIds();
  const [results, setResults] = useState<Message[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback((offset: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('loading');
    api
      .getSavedMessages(PAGE_SIZE, offset, controller.signal)
      .then((page) => {
        setResults((prev) => {
          if (offset === 0) return page;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...page.filter((m) => !seen.has(m.id))];
        });
        setHasMore(page.length >= PAGE_SIZE);
        setStatus('ready');
      })
      .catch((err) => {
        if (!isAbortError(err)) setStatus('failed');
      });
  }, []);

  // Load at first, and again when a message was saved elsewhere. One removed
  // only leaves the list.
  const knownIdsRef = useRef<ReadonlySet<number> | null>(null);
  useEffect(() => {
    const known = knownIdsRef.current;
    knownIdsRef.current = savedIds;
    if (!known || [...savedIds].some((id) => !known.has(id))) fetchPage(0);
  }, [savedIds, fetchPage]);
  useEffect(
    () => () => {
      abortRef.current?.abort();
      knownIdsRef.current = null;
    },
    []
  );

  const shown = results.filter((m) => savedIds.has(m.id));

  return (
    <div className="flex flex-col h-full min-h-0">
      <h2 className="px-4 py-2.5 border-b border-border font-semibold text-base">Saved messages</h2>

      <div className="flex-1 overflow-y-auto">
        {status === 'loading' && results.length === 0 && (
          <ListSkeleton label="Loading saved messages..." />
        )}

        {status === 'failed' && (
          <div className="p-8 text-center text-sm text-muted-foreground" role="alert">
            <p>Could not load saved messages.</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => fetchPage(shown.length)}
            >
              Try again
            </Button>
          </div>
        )}

        {status === 'ready' && shown.length === 0 && (
          <div className="p-8 text-center text-muted-foreground text-sm">
            <p>No saved messages yet.</p>
            <p className="mt-2 text-xs">
              Right-click a message, or press and hold it, and choose Save message.
            </p>
          </div>
        )}

        {shown.map((msg) => {
          const conversationName = getMessageConversationName(msg, contacts, channels);
          return (
            <MessageResultRow
              key={msg.id}
              message={msg}
              conversationName={conversationName}
              myName={myName}
              label={`Saved message in ${conversationName}`}
              onOpen={() =>
                onNavigateToMessage({
                  id: msg.id,
                  type: msg.type,
                  conversation_key: msg.conversation_key,
                  conversation_name: conversationName,
                })
              }
              action={
                <button
                  type="button"
                  className="flex-shrink-0 self-center rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title="Remove from saved"
                  aria-label="Remove from saved"
                  onClick={(e) => {
                    e.stopPropagation();
                    void saveMessage(msg.id, false);
                  }}
                >
                  <BookmarkX className="h-4 w-4" aria-hidden="true" />
                </button>
              }
            />
          );
        })}

        {status === 'loading' && results.length > 0 && (
          <div className="p-4 text-center text-muted-foreground text-sm" role="status">
            Loading...
          </div>
        )}

        {hasMore && status === 'ready' && (
          <div className="p-4 text-center">
            <Button variant="outline" size="sm" onClick={() => fetchPage(shown.length)}>
              Load older saved messages
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
