import { useEffect, useRef } from 'react';
import { Reply, X } from 'lucide-react';

import type { ReplyOffer } from '../hooks/useNotificationReply';
import { parseSenderFromText } from '../utils/messageParser';
import { formatQuote } from './MessageList';

/** Above the message box after a notification was tapped: reply to that message. */
export function ReplyOfferBar({
  offer,
  isRoom,
  contactName,
  onQuote,
  onDone,
}: {
  offer: ReplyOffer;
  isRoom: boolean;
  contactName: string;
  onQuote: (quote: string) => void;
  onDone: () => void;
}) {
  const { message, now } = offer;
  const parsed =
    message.type === 'CHAN'
      ? parseSenderFromText(message.text)
      : { sender: null, content: message.text };
  const inGroup = message.type === 'CHAN' || isRoom;
  const sender = inGroup ? message.sender_name || parsed.sender : contactName;

  const reply = () => {
    onQuote(formatQuote(parsed.content, sender, inGroup));
    onDone();
  };
  // Effects can run twice in development; quote once per offer.
  const quoted = useRef<ReplyOffer | null>(null);
  useEffect(() => {
    if (!now || quoted.current === offer) return;
    quoted.current = offer;
    reply();
  });
  if (now) return null;

  return (
    <div className="mx-4 mb-1 flex items-center gap-1 rounded-md border border-border bg-muted/40 text-xs">
      <button
        type="button"
        onClick={reply}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Reply className="h-3.5 w-3.5 flex-shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 truncate">
          <span className="font-medium text-primary">Reply{sender ? ` to ${sender}` : ''}</span>{' '}
          <span className="text-muted-foreground">{parsed.content}</span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Dismiss reply"
        onClick={onDone}
        className="flex-shrink-0 rounded p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
