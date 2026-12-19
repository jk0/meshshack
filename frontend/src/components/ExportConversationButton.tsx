import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';

/** Download URL for a conversation's whole history. Times use this browser's time zone. */
export function conversationExportUrl(
  type: 'channel' | 'contact',
  key: string,
  format: 'markdown' | 'csv'
): string {
  const params = new URLSearchParams({
    type: type === 'channel' ? 'CHAN' : 'PRIV',
    conversation_key: key,
    format,
  });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz) params.set('tz', tz);
  return `./api/messages/export?${params.toString()}`;
}

const itemClass =
  'block w-full rounded-sm px-3 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none';

export function ExportConversationButton({
  type,
  conversationKey,
}: {
  type: 'channel' | 'contact';
  conversationKey: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="p-1 rounded hover:bg-accent text-lg leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen((v) => !v)}
        title="Export conversation"
        aria-label="Export conversation"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Download className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 w-52 rounded-md border border-border bg-popover p-1 shadow-lg"
        >
          <p className="px-3 pb-1 pt-1.5 text-xs text-muted-foreground">
            Download the whole history
          </p>
          <a
            role="menuitem"
            className={itemClass}
            href={conversationExportUrl(type, conversationKey, 'markdown')}
            download
            onClick={() => setOpen(false)}
          >
            Markdown (.md)
          </a>
          <a
            role="menuitem"
            className={itemClass}
            href={conversationExportUrl(type, conversationKey, 'csv')}
            download
            onClick={() => setOpen(false)}
          >
            Spreadsheet (.csv)
          </a>
        </div>
      )}
    </div>
  );
}
