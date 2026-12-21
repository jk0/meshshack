import type { ReactNode } from 'react';

import type { Channel, Contact, Message } from '../types';
import { formatShortAgo, formatTime, messageBody } from '../utils/messageParser';
import { renderTextWithMentions } from './MessageList';
import { cn } from '@/lib/utils';

export function getMessageConversationName(
  msg: Message,
  contacts: Contact[],
  channels: Channel[]
): string {
  if (msg.type === 'CHAN') {
    const key = msg.conversation_key.toUpperCase();
    return channels.find((c) => c.key.toUpperCase() === key)?.name || key.slice(0, 8);
  }
  const key = msg.conversation_key.toLowerCase();
  return contacts.find((c) => c.public_key.toLowerCase() === key)?.name || key.slice(0, 12);
}

/** One message in a list of messages from many conversations; opens it in its own. */
export function MessageResultRow({
  message,
  conversationName,
  myName,
  label,
  highlighted = false,
  action,
  onOpen,
}: {
  message: Message;
  conversationName: string;
  myName: string | null;
  label: string;
  highlighted?: boolean;
  /** A control at the end of the first line. */
  action?: ReactNode;
  onOpen: () => void;
}) {
  const sender = message.outgoing ? 'You' : message.sender_name;
  return (
    <div
      className={cn(
        'px-4 py-3 border-b border-border/50 border-l-2 cursor-pointer hover:bg-accent/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        highlighted ? 'border-l-badge-mention bg-badge-mention/5' : 'border-l-transparent'
      )}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="flex items-baseline gap-2 mb-0.5">
        <span className="text-[0.8125rem] font-semibold text-foreground truncate">
          {sender || conversationName}
        </span>
        {sender && (
          <span className="text-[0.6875rem] text-muted-foreground truncate">
            in {conversationName}
          </span>
        )}
        <span
          className="text-[0.6875rem] text-muted-foreground ml-auto flex-shrink-0"
          title={formatTime(message.received_at)}
        >
          {formatShortAgo(message.received_at)}
        </span>
        {action}
      </div>
      <div
        className={cn(
          'break-words whitespace-pre-wrap line-clamp-3',
          !highlighted && 'text-foreground/80'
        )}
      >
        {messageBody(message)
          .split('\n')
          .map((line, i, arr) => (
            <span key={i}>
              {renderTextWithMentions(line, myName ?? undefined)}
              {i < arr.length - 1 && <br />}
            </span>
          ))}
      </div>
    </div>
  );
}
