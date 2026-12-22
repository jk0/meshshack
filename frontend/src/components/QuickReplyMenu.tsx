import { useEffect, useRef, useState } from 'react';
import { MessageSquareText } from 'lucide-react';

import { Button } from './ui/button';

/**
 * A button beside the composer that offers saved replies (Settings > Radio app).
 * Picking one puts it in the message box to edit or send.
 */
export function QuickReplyMenu({
  replies,
  disabled,
  onPick,
}: {
  replies: string[];
  disabled?: boolean;
  onPick: (reply: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false);
        return;
      }
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  if (replies.length === 0) return null;

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Quick replies"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <MessageSquareText className="h-4 w-4" aria-hidden="true" />
      </Button>
      {open && (
        <ul
          role="menu"
          aria-label="Quick replies"
          className="absolute bottom-full right-0 z-30 mb-2 max-h-64 w-72 max-w-[calc(100vw-10rem)] overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm shadow-lg"
        >
          {replies.map((reply) => (
            <li key={reply} role="none">
              <button
                type="button"
                role="menuitem"
                className="w-full rounded px-2 py-1.5 text-left hover:bg-accent focus:bg-accent focus:outline-none"
                onClick={() => {
                  setOpen(false);
                  onPick(reply);
                }}
              >
                {reply}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
