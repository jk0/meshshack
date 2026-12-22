import { useEffect, useRef, useState } from 'react';
import { Clock, X } from 'lucide-react';

import { api, type ScheduledMessage } from '../api';
import { refreshScheduledMessages, useScheduledMessages } from '../stores/scheduledMessagesStore';
import { Button } from './ui/button';
import { toast } from './ui/sonner';

export interface ScheduleTarget {
  type: 'channel' | 'contact';
  key: string;
  /** A person, so a message can wait until they are next heard. */
  canWait?: boolean;
}

const REPEAT_LABELS: Record<ScheduledMessage['repeat'], string> = {
  once: 'Once',
  daily: 'Every day',
  weekly: 'Every week',
};

/** `datetime-local` value for a Date, in local time. */
function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function defaultTime(): string {
  const date = new Date(Date.now() + 60 * 60_000);
  date.setMinutes(0, 0, 0);
  return toLocalInput(date);
}

function formatWhen(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Clock button beside the composer: send the typed message later, once or on repeat. */
export function ScheduleMessageButton({
  target,
  text,
  disabled,
  onScheduled,
}: {
  target: ScheduleTarget;
  text: string;
  disabled?: boolean;
  onScheduled: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState(defaultTime);
  const [repeat, setRepeat] = useState<ScheduledMessage['repeat']>('once');
  const [waiting, setWaiting] = useState(false);
  const whenHeard = waiting && !!target.canWait;
  const [saving, setSaving] = useState(false);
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

  const schedule = async () => {
    const sendAt = Math.floor(new Date(when).getTime() / 1000);
    if (!whenHeard && !Number.isFinite(sendAt)) {
      toast.error('Pick a date and time');
      return;
    }
    setSaving(true);
    try {
      await api.createScheduledMessage({
        conversation_type: target.type,
        conversation_key: target.key,
        text: text.trim(),
        ...(whenHeard
          ? { when_heard: true, repeat: 'once' }
          : {
              send_at: sendAt,
              repeat,
              ...(repeat !== 'once' && {
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              }),
            }),
      });
      toast.success('Message scheduled', {
        description: whenHeard
          ? 'It goes out when they are next heard'
          : `${REPEAT_LABELS[repeat]}, ${formatWhen(sendAt)}`,
      });
      setOpen(false);
      onScheduled();
      void refreshScheduledMessages();
    } catch (err) {
      toast.error('Could not schedule the message', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Schedule message"
        aria-expanded={open}
        title={text.trim() ? 'Send later' : 'Type a message to schedule it'}
        disabled={disabled || !text.trim()}
        onClick={() => {
          if (!open) setWhen(defaultTime());
          setOpen((value) => !value);
        }}
      >
        <Clock className="h-4 w-4" aria-hidden="true" />
      </Button>
      {open && (
        <div
          role="dialog"
          aria-label="Schedule message"
          className="absolute bottom-full right-0 z-30 mb-2 w-72 max-w-[calc(100vw-7rem)] space-y-2 rounded-md border border-border bg-popover p-3 text-sm shadow-lg"
        >
          {target.canWait && (
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Send</span>
              <select
                value={whenHeard ? 'heard' : 'time'}
                onChange={(e) => setWaiting(e.target.value === 'heard')}
                className="w-full rounded-md border border-input bg-background px-2 py-1"
              >
                <option value="time">At a time</option>
                <option value="heard">When they are next heard</option>
              </select>
            </label>
          )}
          {!whenHeard && (
            <>
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Send at</span>
                <input
                  type="datetime-local"
                  value={when}
                  onChange={(e) => setWhen(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2 py-1"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Repeat</span>
                <select
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value as ScheduledMessage['repeat'])}
                  className="w-full rounded-md border border-input bg-background px-2 py-1"
                >
                  {Object.entries(REPEAT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <p className="text-xs text-muted-foreground">
            RemoteTerm sends it, so the browser can be closed.{' '}
            {whenHeard
              ? 'It goes out soon after your radio next hears an advert or message from them. After 7 days it is dropped.'
              : "A message that can't go out within 15 minutes of its time is skipped."}
          </p>
          <Button
            type="button"
            className="w-full"
            disabled={saving || disabled || !text.trim()}
            onClick={() => void schedule()}
          >
            {saving ? 'Scheduling…' : 'Schedule'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** This conversation's scheduled messages, above the composer, each cancellable. */
export function ScheduledMessagesStrip({ target }: { target: ScheduleTarget }) {
  const scheduled = useScheduledMessages(target.type, target.key);
  if (scheduled.length === 0) return null;

  const cancel = async (item: ScheduledMessage) => {
    try {
      await api.deleteScheduledMessage(item.id);
    } catch (err) {
      toast.error('Could not cancel', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
    void refreshScheduledMessages();
  };

  return (
    <ul className="mx-4 mb-1 space-y-1 text-xs" aria-label="Scheduled messages">
      {scheduled.map((item) => (
        <li
          key={item.id}
          className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-2 py-1"
        >
          <Clock className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" title={item.text}>
            <span className="text-muted-foreground">
              {item.when_heard
                ? `When next heard, until ${formatWhen(item.next_at)}`
                : formatWhen(item.next_at)}
              {item.repeat !== 'once' && `, ${REPEAT_LABELS[item.repeat].toLowerCase()}`}:
            </span>{' '}
            {item.text}
            {item.last_error && (
              <span className="ml-1 text-warning" title={item.last_error}>
                (last run not sent)
              </span>
            )}
          </span>
          <button
            type="button"
            aria-label={`Cancel scheduled message: ${item.text}`}
            className="flex-shrink-0 rounded text-muted-foreground hover:text-foreground"
            onClick={() => void cancel(item)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
