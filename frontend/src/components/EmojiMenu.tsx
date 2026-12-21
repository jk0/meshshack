import { useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';

import { usePreferenceSync } from '../utils/livePreferences';
import { Button } from './ui/button';
import { storeSet } from '../utils/syncedStorage';

/**
 * Common emoji, each a single code point shown in color: 3 or 4 bytes of a mesh message, where
 * flags, skin tones and joined emoji take 8 to 25.
 */
export const EMOJI: ReadonlyArray<readonly [string, string]> = [
  ['😀', 'grinning'],
  ['😂', 'tears of joy'],
  ['🙂', 'smiling'],
  ['😉', 'winking'],
  ['😍', 'heart eyes'],
  ['😎', 'sunglasses'],
  ['🤔', 'thinking'],
  ['😐', 'neutral'],
  ['🙄', 'eye roll'],
  ['😴', 'sleeping'],
  ['😢', 'crying'],
  ['😡', 'angry'],
  ['😱', 'screaming'],
  ['🤯', 'mind blown'],
  ['🥳', 'party'],
  ['🤷', 'shrug'],
  ['👍', 'thumbs up'],
  ['👎', 'thumbs down'],
  ['👌', 'OK'],
  ['👋', 'wave'],
  ['🙏', 'thanks'],
  ['👏', 'clapping'],
  ['💪', 'strong'],
  ['👀', 'eyes'],
  ['💖', 'heart'],
  ['🔥', 'fire'],
  ['🎉', 'celebration'],
  ['💯', 'hundred'],
  ['✅', 'check'],
  ['❌', 'cross'],
  ['❓', 'question'],
  ['📡', 'antenna'],
  ['📻', 'radio'],
  ['🔋', 'battery'],
  ['⚡', 'lightning'],
  ['☔', 'rain'],
  ['🌞', 'sun'],
  ['🚗', 'car'],
  ['☕', 'coffee'],
  ['🍺', 'beer'],
];

const RECENT_KEY = 'remoteterm-recent-emoji';
const RECENT_MAX = 8;

function loadRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((e) => typeof e === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecent(emoji: string): string[] {
  const next = [emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, RECENT_MAX);
  try {
    storeSet(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private browsing or full storage: recents just don't stick.
  }
  return next;
}

const NAMES = new Map(EMOJI.map(([emoji, name]) => [emoji, name]));

/**
 * A button beside the composer with a small grid of emoji; the ones used
 * lately come first. Stays open so several can be picked.
 */
export function EmojiMenu({
  disabled,
  onPick,
}: {
  disabled?: boolean;
  onPick: (emoji: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  usePreferenceSync(() => setRecent(loadRecent()), RECENT_KEY);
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

  const pick = (emoji: string) => {
    setRecent(saveRecent(emoji));
    onPick(emoji);
  };

  const cell = (emoji: string, key: string) => (
    <button
      key={key}
      type="button"
      aria-label={NAMES.get(emoji) ?? emoji}
      title={NAMES.get(emoji) ?? emoji}
      // Keep focus (and the cursor position) in the message box.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => pick(emoji)}
      className="flex h-9 w-9 items-center justify-center rounded text-xl hover:bg-accent focus:bg-accent focus:outline-none"
    >
      {emoji}
    </button>
  );

  return (
    // Phones have an emoji key; keep their narrow composer row clear.
    <div ref={rootRef} className="relative hidden flex-shrink-0 sm:block">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Emoji"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((value) => !value)}
      >
        <Smile className="h-4 w-4" aria-hidden="true" />
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Emoji"
          className="absolute bottom-full right-0 z-30 mb-2 w-[20rem] max-w-[85vw] rounded-md border border-border bg-popover p-2 shadow-lg"
        >
          {recent.length > 0 && (
            <>
              <div className="px-1 pb-1 text-xs text-muted-foreground">Recent</div>
              <div className="mb-2 flex flex-wrap border-b border-border pb-2">
                {recent.map((emoji) => cell(emoji, `recent-${emoji}`))}
              </div>
            </>
          )}
          <div className="flex flex-wrap">{EMOJI.map(([emoji]) => cell(emoji, emoji))}</div>
          <div className="px-1 pt-1 text-xs text-muted-foreground">
            Each emoji uses 3 to 4 bytes
          </div>
        </div>
      )}
    </div>
  );
}
