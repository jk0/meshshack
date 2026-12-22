import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { api } from '../api';
import type { ChangelogEntry } from '../types';
import { useAppVersion } from '../stores/healthStore';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { storeSet } from '../utils/syncedStorage';

const LAST_SEEN_VERSION_KEY = 'remoteterm-last-seen-version';
/** Entries shown when opened by hand. */
const MAX_BROWSE_ENTRIES = 10;
/** Entries shown after an update from a version that is no longer listed. */
const MAX_NEW_ENTRIES = 5;

/**
 * Entries added since `lastSeen`, newest first. When `lastSeen` is not in the
 * list (an old version, or a changelog that was trimmed), show the newest few.
 */
export function entriesSince(entries: ChangelogEntry[], lastSeen: string): ChangelogEntry[] {
  const index = entries.findIndex((entry) => entry.version === lastSeen);
  return (index === -1 ? entries : entries.slice(0, index)).slice(0, MAX_NEW_ENTRIES);
}

function renderInline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 1 ? (
      <code key={i} className="rounded bg-muted px-1 text-[0.85em]">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    )
  );
}

/** The changelog's Markdown is paragraphs and "* " bullets; render just that. */
function EntryBody({ body }: { body: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={blocks.length} className="list-disc space-y-1 pl-5">
        {bullets.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    bullets = [];
  };
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (/^[*-] /.test(trimmed)) {
      bullets.push(trimmed.slice(2));
    } else if (trimmed) {
      flush();
      blocks.push(
        <p key={blocks.length} className="text-muted-foreground">
          {renderInline(trimmed)}
        </p>
      );
    } else {
      flush();
    }
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

interface WhatsNewState {
  entries: ChangelogEntry[];
  title: string;
}

/**
 * Shows the new changelog entries once after the app is updated, and the
 * recent changelog when opened from Settings > About.
 */
export function useWhatsNew({ announceUpdates = true }: { announceUpdates?: boolean } = {}) {
  const appVersion = useAppVersion();
  const version = announceUpdates ? appVersion : null;
  const [state, setState] = useState<WhatsNewState | null>(null);

  useEffect(() => {
    if (!version || version === 'unknown') return;
    let lastSeen: string | null = null;
    try {
      lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
      if (lastSeen === null) {
        // First visit: nothing to compare against, and nothing to announce.
        storeSet(LAST_SEEN_VERSION_KEY, version);
        return;
      }
    } catch {
      return;
    }
    if (lastSeen === version) return;
    let cancelled = false;
    api
      .getChangelog()
      .then(({ entries }) => {
        if (cancelled) return;
        const fresh = entriesSince(entries, lastSeen);
        if (fresh.length > 0) {
          setState({ entries: fresh, title: `What's new in ${version}` });
        } else {
          storeSet(LAST_SEEN_VERSION_KEY, version);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [version]);

  const close = useCallback(() => {
    setState(null);
    if (version) {
      try {
        storeSet(LAST_SEEN_VERSION_KEY, version);
      } catch {
        // Private mode: the dialog may show again next time, which is harmless.
      }
    }
  }, [version]);

  const openChangelog = useCallback(() => {
    api
      .getChangelog()
      .then(({ entries }) =>
        setState({ entries: entries.slice(0, MAX_BROWSE_ENTRIES), title: "What's new" })
      )
      .catch(() => {});
  }, []);

  return { state, close, openChangelog };
}

export function WhatsNewDialog({
  state,
  onClose,
}: {
  state: WhatsNewState | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader className="shrink-0 px-6 sm:px-0 sm:pr-8">
          <DialogTitle>{state?.title}</DialogTitle>
          <DialogDescription>Changes in recent versions of RemoteTerm.</DialogDescription>
        </DialogHeader>
        {/* Only the list scrolls, so both ways to close stay in reach. */}
        <div
          role="region"
          aria-label="Changes"
          tabIndex={0}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain text-sm focus:outline-none"
        >
          {state?.entries.map((entry) => (
            <section key={entry.version}>
              <h3 className="mb-1.5 font-semibold">
                {entry.version}
                {entry.date && (
                  <span className="ml-2 font-normal text-muted-foreground">{entry.date}</span>
                )}
              </h3>
              <EntryBody body={entry.body} />
            </section>
          ))}
        </div>
        <Button className="h-11 w-full shrink-0 sm:h-10" onClick={onClose}>
          Got it
        </Button>
      </DialogContent>
    </Dialog>
  );
}
