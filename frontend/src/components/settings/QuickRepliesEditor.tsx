import { useState } from 'react';
import { X } from 'lucide-react';

import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { toast } from '../ui/sonner';

const MAX_QUICK_REPLIES = 30;
const MAX_QUICK_REPLY_LENGTH = 200;

/** Saved message texts offered by the quick-reply button beside the message box. */
export function QuickRepliesEditor({
  replies,
  onSave,
}: {
  replies: string[];
  onSave: (replies: string[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (next: string[]) => {
    setSaving(true);
    try {
      await onSave(next);
      return true;
    } catch (err) {
      toast.error('Failed to save quick replies', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async () => {
    const reply = draft.trim();
    if (!reply) return;
    if (replies.includes(reply)) {
      setDraft('');
      return;
    }
    if (await save([...replies, reply])) setDraft('');
  };

  const full = replies.length >= MAX_QUICK_REPLIES;

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold tracking-tight">Quick Replies</h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        Messages you send often, such as a net check-in or &quot;Copy, thanks!&quot;. The
        quick-reply button beside the message box puts one in the box, ready to edit or send.
      </p>
      {replies.length > 0 && (
        <ul className="space-y-1" aria-label="Quick replies">
          {replies.map((reply) => (
            <li
              key={reply}
              className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-sm"
            >
              <span className="min-w-0 break-words">{reply}</span>
              <button
                type="button"
                aria-label={`Remove ${reply}`}
                disabled={saving}
                className="flex-shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => void save(replies.filter((r) => r !== reply))}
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
          maxLength={MAX_QUICK_REPLY_LENGTH}
          placeholder="e.g. Checking in, all good here"
          aria-label="New quick reply"
          disabled={saving || full}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={saving || !draft.trim() || full}>
          Add
        </Button>
      </form>
    </div>
  );
}
