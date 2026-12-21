import { useEffect, useRef, useState } from 'react';
import { BarChart3, Loader2, MapPin, Paperclip, Plus } from 'lucide-react';

import { useFileHost } from '../stores/fileHostStore';
import { canShareLocation, getMyLocationLink } from '../utils/location';
import { PollDialog } from './PollDialog';
import { Button } from './ui/button';
import { toast } from './ui/sonner';

const ITEM_CLASS =
  'flex w-full items-center gap-2.5 rounded px-2 py-2 text-left hover:bg-accent focus:bg-accent focus:outline-none';

/** The "+" beside the message box: things to add to a message. */
export function ComposerMenu({
  disabled,
  busy = false,
  maxBytes,
  onAttach,
  onInsert,
  onSendPoll,
}: {
  disabled?: boolean;
  /** Something is uploading. */
  busy?: boolean;
  maxBytes: number;
  onAttach: () => void;
  /** Add text to the message box; nothing is sent. */
  onInsert: (text: string) => void;
  onSendPoll: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { name: fileHost } = useFileHost();
  const [locating, setLocating] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false);
      } else if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const shareLocation = async () => {
    setLocating(true);
    try {
      onInsert(await getMyLocationLink());
    } catch (err) {
      toast.error('Could not get your location', {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLocating(false);
    }
  };

  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Add to message"
        title="Add to message"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled || locating}
        onClick={() => setOpen((value) => !value)}
      >
        {locating || busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Plus className="h-4 w-4" aria-hidden="true" />
        )}
      </Button>
      {open && (
        <div
          role="menu"
          aria-label="Add to message"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-56 -translate-x-1/2 rounded-md border border-border bg-popover p-1 text-sm shadow-lg"
        >
          {/* Wider screens have a paperclip of their own. */}
          <button
            type="button"
            role="menuitem"
            className={`${ITEM_CLASS} sm:hidden`}
            onClick={pick(onAttach)}
          >
            <Paperclip className="h-4 w-4" aria-hidden="true" />
            <span>
              Attach a file
              <span className="block text-xs text-muted-foreground">
                Uploaded to {fileHost}; anyone with the link can open it
              </span>
            </span>
          </button>
          {canShareLocation() && (
            <button
              type="button"
              role="menuitem"
              className={ITEM_CLASS}
              onClick={pick(() => void shareLocation())}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              Add my location
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={ITEM_CLASS}
            onClick={pick(() => setPollOpen(true))}
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
            New poll
          </button>
        </div>
      )}
      <PollDialog
        open={pollOpen}
        maxBytes={maxBytes}
        onOpenChange={setPollOpen}
        onSend={onSendPoll}
      />
    </div>
  );
}
