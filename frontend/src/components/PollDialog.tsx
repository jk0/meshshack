import { useState } from 'react';
import { Plus, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { QUICK_EMOJIS } from '../utils/meshcoreOpenPayloads';
import { buildPollText, MAX_POLL_OPTIONS } from '../utils/poll';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';

const encoder = new TextEncoder();

/** Write a poll. Closes at once; a failed send puts the text in the message box. */
export function PollDialog({
  open,
  maxBytes,
  onOpenChange,
  onSend,
}: {
  open: boolean;
  /** The longest message this conversation carries. */
  maxBytes: number;
  onOpenChange: (open: boolean) => void;
  onSend: (text: string) => void;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);

  const filled = options.filter((option) => option.trim());
  const text = buildPollText(question, filled);
  const bytes = encoder.encode(text).length;
  const tooLong = bytes > maxBytes;
  const ready = question.trim() !== '' && filled.length >= 2 && !tooLong;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New poll</DialogTitle>
          <DialogDescription>
            Sent as a normal message. People vote by reacting with an option&apos;s emoji, here or
            in MeshCore Open. Each vote is a message on the mesh.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!ready) return;
            onSend(text);
            setQuestion('');
            setOptions(['', '']);
            onOpenChange(false);
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="poll-question">Question</Label>
            <Input
              id="poll-question"
              value={question}
              autoComplete="off"
              onChange={(e) => setQuestion(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            {options.map((option, i) => (
              <div key={i} className="flex items-center gap-2">
                <span aria-hidden="true">{QUICK_EMOJIS[i]}</span>
                <Input
                  value={option}
                  aria-label={`Option ${i + 1}`}
                  placeholder={`Option ${i + 1}`}
                  autoComplete="off"
                  onChange={(e) =>
                    setOptions((prev) => prev.map((o, j) => (j === i ? e.target.value : o)))
                  }
                />
                {options.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove option ${i + 1}`}
                    onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
            {options.length < MAX_POLL_OPTIONS && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOptions((prev) => [...prev, ''])}
              >
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                Add option
              </Button>
            )}
          </div>
          <DialogFooter className="items-center gap-2">
            <span
              className={cn(
                'text-xs tabular-nums sm:mr-auto',
                tooLong ? 'font-medium text-destructive' : 'text-muted-foreground'
              )}
            >
              {bytes}/{maxBytes}
              {tooLong && ' — too long for one message'}
            </span>
            <Button type="submit" disabled={!ready}>
              Send poll
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
