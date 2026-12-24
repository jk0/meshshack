import { useEffect, useState } from 'react';

import { api } from '../api';
import { isOnFileHost } from '../stores/fileHostStore';
import type { LinkPreview } from '../types';
import { attachmentPictureSrc } from '../utils/attachmentLink';
import { parseLocationLink } from '../utils/location';

/** Answers already asked for, so scrolling back does not ask again. */
const previews = new Map<string, Promise<LinkPreview | null>>();
const MAX_KEPT = 300;
const STORED_KEY = 'meshshack-link-preview-answers';
/**
 * The answers that have come, so a card is drawn whole when its chat is opened
 * again. Kept on this device, so that also holds after the app starts again.
 */
const answers = loadStored();
let storeTimer: ReturnType<typeof setTimeout> | null = null;

function loadStored(): Map<string, LinkPreview> {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(STORED_KEY) ?? '[]');
    return new Map(
      (Array.isArray(entries) ? entries : []).filter(
        (entry): entry is [string, LinkPreview] =>
          Array.isArray(entry) &&
          typeof entry[0] === 'string' &&
          typeof entry[1]?.title === 'string' &&
          typeof entry[1]?.site === 'string'
      )
    );
  } catch {
    return new Map();
  }
}

function keepAnswer(url: string, answer: LinkPreview): void {
  answers.delete(url);
  answers.set(url, answer);
  if (answers.size > MAX_KEPT) answers.delete(answers.keys().next().value!);
  // A chat with many links brings many answers at once: write them together.
  storeTimer ??= setTimeout(() => {
    storeTimer = null;
    try {
      localStorage.setItem(STORED_KEY, JSON.stringify([...answers]));
    } catch {
      // No room or no storage: they are asked for again next time.
    }
  }, 500);
}

function loadPreview(url: string): Promise<LinkPreview | null> {
  let preview = previews.get(url);
  if (!preview) {
    preview = api.getLinkPreview(url).then(
      (answer) => {
        keepAnswer(url, answer);
        return answer;
      },
      // Offline, or the page is gone: what was known still stands.
      () => answers.get(url) ?? null
    );
    previews.set(url, preview);
    if (previews.size > MAX_KEPT) {
      previews.delete(previews.keys().next().value!);
    }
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
  const [preview, setPreview] = useState(() => answers.get(url) ?? null);
  useEffect(() => {
    let cancelled = false;
    setPreview(answers.get(url) ?? null);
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
