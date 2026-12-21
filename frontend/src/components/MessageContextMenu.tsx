import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AtSign,
  Bookmark,
  BookmarkX,
  Copy,
  Info,
  Link,
  MailOpen,
  Quote,
  Route,
  Send,
  Trash2,
} from 'lucide-react';

import { cn } from '@/lib/utils';
import { saveMessage, useSavedMessageIds } from '../stores/savedMessagesStore';
import { copyText } from '../utils/copyText';
import { messageLinkUrl } from '../utils/messageLink';
import { QUICK_EMOJIS } from '../utils/meshcoreOpenPayloads';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

/** What the menu can do for one message. Each action is present only when it applies. */
export interface MessageMenuTarget {
  messageId: number;
  /** Message text as shown, without the "sender: " prefix. */
  text: string;
  outgoing: boolean;
  /** Whether the radio has confirmed it (an echo or an ACK). */
  confirmed: boolean;
  senderLabel: string | null;
  onMention?: () => void;
  onQuote?: () => void;
  onMarkUnread?: () => void;
  onSenderInfo?: () => void;
  onViewPaths?: () => void;
  onResend?: () => void;
  onDelete?: () => Promise<void>;
  /** Send a MeshCore Open reaction with this emoji. */
  onReact?: (emoji: string) => void;
}

export interface MessageMenuState {
  target: MessageMenuTarget;
  x: number;
  y: number;
}

interface MessageContextMenuProps {
  state: MessageMenuState | null;
  onClose: () => void;
  onCopied?: (what: 'text' | 'link') => void;
}

const MENU_MARGIN = 8;

function MenuItem({
  icon,
  children,
  destructive,
  onSelect,
}: {
  icon: ReactNode;
  children: ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(
        'flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent sm:py-1.5',
        destructive && 'text-destructive'
      )}
      onClick={onSelect}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
        {icon}
      </span>
      {children}
    </button>
  );
}

/**
 * Right-click (or press-and-hold) menu for a message. Rendered once per list and
 * positioned at the pointer, kept inside the viewport.
 */
export function MessageContextMenu({ state, onClose, onCopied }: MessageContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MessageMenuTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  useLayoutEffect(() => {
    if (!state || !menuRef.current) {
      setPosition(null);
      return;
    }
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = window.innerWidth - rect.width - MENU_MARGIN;
    const maxTop = window.innerHeight - rect.height - MENU_MARGIN;
    setPosition({
      left: Math.max(MENU_MARGIN, Math.min(state.x, maxLeft)),
      top: Math.max(MENU_MARGIN, Math.min(state.y, maxTop)),
    });
    menuRef.current.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
      );
      if (items.length === 0) return;
      event.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(current + step + items.length) % items.length].focus();
    };
    const close = () => onClose();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    // Capture phase: the message list scrolls inside its own container.
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [state, onClose]);

  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  const copy = (text: string, what: 'text' | 'link' = 'text') => {
    void copyText(text).then((copied) => {
      if (copied) onCopied?.(what);
    });
  };

  const target = state?.target ?? null;
  const saved = useSavedMessageIds().has(target?.messageId ?? -1);

  return (
    <>
      {state && target && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Message actions"
          className="fixed z-50 min-w-[12rem] rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          style={{
            left: position?.left ?? state.x,
            top: position?.top ?? state.y,
            visibility: position ? 'visible' : 'hidden',
          }}
        >
          {target.onReact && (
            <div
              role="group"
              aria-label="React"
              className="mb-1 flex justify-between gap-0.5 border-b border-border px-1 pb-1"
            >
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  role="menuitem"
                  aria-label={`React with ${emoji}`}
                  onClick={run(() => target.onReact?.(emoji))}
                  className="flex h-10 w-10 items-center justify-center rounded-md text-xl outline-none transition-colors hover:bg-accent focus-visible:bg-accent sm:h-8 sm:w-8 sm:text-lg"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <MenuItem icon={<Copy className="h-4 w-4" />} onSelect={run(() => copy(target.text))}>
            Copy text
          </MenuItem>
          {target.onQuote && (
            <MenuItem icon={<Quote className="h-4 w-4" />} onSelect={run(target.onQuote)}>
              Quote reply
            </MenuItem>
          )}
          {target.onMention && (
            <MenuItem icon={<AtSign className="h-4 w-4" />} onSelect={run(target.onMention)}>
              Mention {target.senderLabel}
            </MenuItem>
          )}
          <MenuItem
            icon={<Link className="h-4 w-4" />}
            onSelect={run(() => copy(messageLinkUrl(target.messageId), 'link'))}
          >
            Copy link
          </MenuItem>
          <MenuItem
            icon={saved ? <BookmarkX className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
            onSelect={run(() => void saveMessage(target.messageId, !saved))}
          >
            {saved ? 'Remove from saved' : 'Save message'}
          </MenuItem>
          {target.onMarkUnread && (
            <MenuItem icon={<MailOpen className="h-4 w-4" />} onSelect={run(target.onMarkUnread)}>
              Mark unread from here
            </MenuItem>
          )}
          {target.onSenderInfo && (
            <MenuItem icon={<Info className="h-4 w-4" />} onSelect={run(target.onSenderInfo)}>
              Sender info
            </MenuItem>
          )}
          {target.onViewPaths && (
            <MenuItem icon={<Route className="h-4 w-4" />} onSelect={run(target.onViewPaths)}>
              {target.outgoing ? 'View echoes' : 'View paths'}
            </MenuItem>
          )}
          {target.onResend && (
            <MenuItem icon={<Send className="h-4 w-4" />} onSelect={run(target.onResend)}>
              Send again
            </MenuItem>
          )}
          {target.onDelete && (
            <MenuItem
              icon={<Trash2 className="h-4 w-4" />}
              destructive
              onSelect={run(() => setConfirmDelete(target))}
            >
              Delete…
            </MenuItem>
          )}
        </div>
      )}

      <Dialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setConfirmDelete(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>
              {confirmDelete?.confirmed
                ? 'It is removed from RemoteTerm only. It was already sent over the mesh, and others keep their copy.'
                : 'It is removed from RemoteTerm and any automatic retries stop. It may already have reached others: no confirmation only means none was heard.'}
            </DialogDescription>
          </DialogHeader>
          {confirmDelete && (
            <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-sm">
              {confirmDelete.text}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={deleting}
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                if (!confirmDelete?.onDelete) return;
                setDeleting(true);
                try {
                  await confirmDelete.onDelete();
                  setConfirmDelete(null);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
