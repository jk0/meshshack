import { useState } from 'react';
import { X } from 'lucide-react';

import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { toast } from '../ui/sonner';

const MAX_WATCH_WORDS = 20;

/**
 * Words or phrases that count as a mention: an incoming message containing one
 * (any case) lights the conversation's mention badge, lists in Mentions and
 * notifies like an @[name] mention.
 */
export function WatchWordsEditor({
  words,
  onSave,
}: {
  words: string[];
  onSave: (words: string[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (next: string[]) => {
    setSaving(true);
    try {
      await onSave(next);
      return true;
    } catch (err) {
      toast.error('Failed to save watch words', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async () => {
    const word = draft.trim().replace(/\s+/g, ' ');
    if (!word) return;
    if (words.some((w) => w.toLowerCase() === word.toLowerCase())) {
      setDraft('');
      return;
    }
    if (await save([...words, word])) setDraft('');
  };

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Watch Words</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        Incoming messages containing any of these words or phrases (any case) count as mentions:
        they light the mention badge, show in Mentions, and notify like an @mention of your name.{' '}
        <code>{'{name}'}</code> stands for your radio&apos;s name, so <code>{'{name}'}</code>{' '}
        catches any message containing it, without the @ too (&quot;{'{name}'} Mobile&quot;
        included).
      </p>
      {words.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Watch words">
          {words.map((word) => (
            <li
              key={word}
              className="flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 text-sm"
            >
              {word}
              <button
                type="button"
                aria-label={`Remove ${word}`}
                disabled={saving}
                className="rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => void save(words.filter((w) => w !== word))}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Input
          value={draft}
          maxLength={40}
          placeholder="e.g. {name}, net check"
          aria-label="New watch word"
          disabled={saving || words.length >= MAX_WATCH_WORDS}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={saving || draft.trim().length < 2 || words.length >= MAX_WATCH_WORDS}
        >
          Add
        </Button>
      </form>
    </div>
  );
}
