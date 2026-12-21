import { useState, type MouseEvent, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ExternalLink, X } from 'lucide-react';

/**
 * A picture link that opens the picture full size over a darkened page.
 * A modified or middle click still follows the link, so it can open in a new tab.
 */
export function ImageViewer({
  url,
  src,
  alt,
  className,
  children,
}: {
  url: string;
  src: string;
  alt: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    setOpen(true);
  };

  return (
    <>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={`cursor-zoom-in ${className ?? ''}`}
        onClick={onClick}
      >
        {children}
      </a>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/85 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center p-4 outline-none sm:p-10"
            onClick={() => setOpen(false)}
            aria-describedby={undefined}
          >
            <DialogPrimitive.Title className="sr-only">{alt}</DialogPrimitive.Title>
            <img src={src} alt={alt} className="max-h-full max-w-full rounded-md object-contain" />
            <div className="absolute right-3 top-3 flex gap-2">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
                className="rounded-full bg-black/60 p-2 text-white/80 hover:text-white"
                title="Open original"
              >
                <ExternalLink className="h-5 w-5" aria-hidden="true" />
                <span className="sr-only">Open original</span>
              </a>
              <DialogPrimitive.Close
                className="rounded-full bg-black/60 p-2 text-white/80 hover:text-white"
                title="Close"
              >
                <X className="h-5 w-5" aria-hidden="true" />
                <span className="sr-only">Close</span>
              </DialogPrimitive.Close>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
