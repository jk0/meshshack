import { useEffect, useState } from 'react';

import { api } from '../api';
import { isOnFileHost } from '../stores/fileHostStore';
import type { LinkPreview } from '../types';
import { attachmentPictureSrc } from '../utils/attachmentLink';
import { parseLocationLink } from '../utils/location';

/** Answers already asked for, so scrolling back does not ask again. */
const previews = new Map<string, Promise<LinkPreview | null>>();
const MAX_KEPT = 300;

function loadPreview(url: string): Promise<LinkPreview | null> {
  let preview = previews.get(url);
  if (!preview) {
    preview = api.getLinkPreview(url).catch(() => null);
    previews.set(url, preview);
    if (previews.size > MAX_KEPT) previews.delete(previews.keys().next().value!);
  }
  return preview;
}

/** The first link in a message that does not already show as something else. */
export function findPreviewLink(text: string): string | null {
  for (const [found] of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const url = found.replace(/[.,;:!?)\]]+$/, '');
    if (!attachmentPictureSrc(url) && !isOnFileHost(url) && !parseLocationLink(url)) return url;
  }
  return null;
}

/** Title and description of a linked page; nothing until, or unless, they are known. */
export function LinkPreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    void loadPreview(url).then((result) => {
      if (!cancelled) setPreview(result);
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!preview) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="my-1 block w-96 max-w-full whitespace-normal rounded-md border border-border border-l-2 border-l-primary bg-background/60 px-3 py-2 transition-colors hover:bg-accent"
    >
      <span className="block truncate text-xs text-muted-foreground">{preview.site}</span>
      <span className="line-clamp-2 break-words text-sm font-medium">{preview.title}</span>
      {preview.description && (
        <span className="line-clamp-2 break-words text-xs text-muted-foreground">
          {preview.description}
        </span>
      )}
    </a>
  );
}
