import { prepareAttachment } from '../utils/prepareAttachment';
import {
  useState,
  useCallback,
  useImperativeHandle,
  forwardRef,
  useRef,
  useEffect,
  useMemo,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Loader2, Paperclip, SendHorizontal, Upload } from 'lucide-react';
import { api } from '../api';
import { noteUploaded, useFileHost } from '../stores/fileHostStore';
import { Button } from './ui/button';
import { ComposerMenu } from './ComposerMenu';
import { EmojiMenu } from './EmojiMenu';
import { QuickReplyMenu } from './QuickReplyMenu';
import { ScheduleMessageButton, type ScheduleTarget } from './ScheduleMessage';
import { toast } from './ui/sonner';
import { cn } from '@/lib/utils';
import {
  getTextReplaceEnabled,
  getTextReplaceMapJson,
  applyTextReplacements,
} from '../utils/textReplace';
import { loadDraft, saveDraft } from '../utils/drafts';
import { gifIdFromInput } from '../utils/meshcoreOpenPayloads';

// MeshCore message size limits (empirically determined from LoRa packet constraints)
// Direct delivery allows ~156 bytes; multi-hop requires buffer for path growth.
// Channels include "sender: " prefix in the encrypted payload.
// All limits are in bytes (UTF-8), not characters, since LoRa packets are byte-constrained.
const DM_HARD_LIMIT = 156; // Max bytes for direct delivery
const DM_WARNING_THRESHOLD = 140; // Conservative for multi-hop
const CHANNEL_HARD_LIMIT = 156; // Base byte limit before sender overhead
const CHANNEL_WARNING_THRESHOLD = 120; // Conservative for multi-hop
const CHANNEL_DANGER_BUFFER = 8; // Red zone starts this many bytes before hard limit

const textEncoder = new TextEncoder();
const RADIO_NO_RESPONSE_SNIPPET = 'no response was heard back';
/** Get UTF-8 byte length of a string (LoRa packets are byte-constrained, not character-constrained). */
function byteLen(s: string): number {
  return textEncoder.encode(s).length;
}

interface MessageInputProps {
  onSend: (text: string) => Promise<void>;
  disabled: boolean;
  placeholder?: string;
  /** Conversation type for character limit calculation */
  conversationType?: 'contact' | 'channel' | 'raw';
  /** Sender name (radio name) for channel message limit calculation */
  senderName?: string;
  /** Saves unsent text under this key, per conversation, across reloads. */
  draftKey?: string;
  /** Saved replies offered beside the box; picking one fills it in. */
  quickReplies?: string[];
  /** Where a scheduled send of the typed text goes; no schedule button without it. */
  scheduleTarget?: ScheduleTarget;
}

type LimitState = 'normal' | 'warning' | 'danger' | 'error';

export interface MessageInputHandle {
  appendText: (text: string) => void;
  /** Start the message with `@[name] `, once, keeping anything already typed. */
  replyTo: (name: string) => void;
  focus: () => void;
}

export const MessageInput = forwardRef<MessageInputHandle, MessageInputProps>(function MessageInput(
  {
    onSend,
    disabled,
    placeholder,
    conversationType,
    senderName,
    draftKey,
    quickReplies = [],
    scheduleTarget,
  },
  ref
) {
  const [text, setText] = useState(() => loadDraft(draftKey));
  // Switching conversation swaps in that conversation's draft. Adjusted during
  // render so the save effect below never pairs one key with another's text.
  const [textDraftKey, setTextDraftKey] = useState(draftKey);
  if (textDraftKey !== draftKey) {
    setTextDraftKey(draftKey);
    setText(loadDraft(draftKey));
  }
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => {
    saveDraft(textDraftKey, text);
  }, [textDraftKey, text]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  /** Resize textarea to fit content, clamped between 1 row and ~6 rows. */
  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    // Clamp: min 40px (≈1 row), max 160px (≈6 rows)
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { name: fileHost } = useFileHost();
  const [uploading, setUploading] = useState(0);

  /** Upload files and add their links to the message. */
  const attachFiles = useCallback((files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const into = draftKeyRef.current;
    setUploading((n) => n + list.length);
    for (const file of list) {
      prepareAttachment(file)
        .then((ready) => api.uploadAttachment(ready))
        .then(({ url }) => {
          noteUploaded(url);
          const add = (prev: string) => (prev.trim() ? `${prev.trimEnd()} ${url}` : url);
          if (draftKeyRef.current === into) {
            setText(add);
            textareaRef.current?.focus();
          } else {
            saveDraft(into, add(loadDraft(into)));
          }
        })
        .catch((err: unknown) => {
          toast.error(`Could not upload ${file.name || 'file'}`, {
            description: err instanceof Error ? err.message : undefined,
          });
        })
        .finally(() => setUploading((n) => n - 1));
    }
  }, []);

  useImperativeHandle(ref, () => ({
    appendText: (appendedText: string) => {
      setText((prev) => prev + appendedText);
      textareaRef.current?.focus();
    },
    replyTo: (name: string) => {
      const mention = `@[${name}]`;
      setText((prev) => {
        if (prev.includes(mention)) return prev;
        const rest = prev.trimStart();
        return rest ? `${mention} ${rest}` : `${mention} `;
      });
      const el = textareaRef.current;
      if (el) {
        el.focus();
        // Cursor to the end, after React puts the new text in.
        requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
      }
    },
    focus: () => {
      textareaRef.current?.focus();
    },
  }));

  // Re-measure height whenever text changes (covers programmatic updates like appendText)
  useEffect(() => {
    autoResize();
  }, [text, autoResize]);

  // Calculate character limits based on conversation type
  const limits = useMemo(() => {
    if (conversationType === 'contact') {
      return {
        warningAt: DM_WARNING_THRESHOLD,
        dangerAt: DM_HARD_LIMIT, // Same as hard limit for DMs (no intermediate red zone)
        hardLimit: DM_HARD_LIMIT,
      };
    } else if (conversationType === 'channel') {
      // Channel hard limit = 156 bytes - senderName bytes - 2 (for ": " separator)
      const nameByteLen = senderName ? byteLen(senderName) : 10;
      const hardLimit = Math.max(1, CHANNEL_HARD_LIMIT - nameByteLen - 2);
      return {
        warningAt: CHANNEL_WARNING_THRESHOLD,
        dangerAt: Math.max(1, hardLimit - CHANNEL_DANGER_BUFFER),
        hardLimit,
      };
    }
    return null; // Raw/other - no limits
  }, [conversationType, senderName]);

  // UTF-8 byte length of the current text (LoRa packets are byte-constrained)
  const textByteLen = useMemo(() => byteLen(text), [text]);

  // Determine current limit state
  const { limitState, warningMessage } = useMemo((): {
    limitState: LimitState;
    warningMessage: string | null;
  } => {
    if (!limits) return { limitState: 'normal', warningMessage: null };

    if (textByteLen > limits.hardLimit) {
      return { limitState: 'error', warningMessage: 'too long for one message' };
    }
    if (textByteLen >= limits.dangerAt) {
      return { limitState: 'danger', warningMessage: 'may impact multi-repeater hop delivery' };
    }
    if (textByteLen >= limits.warningAt) {
      return { limitState: 'warning', warningMessage: 'may impact multi-repeater hop delivery' };
    }
    return { limitState: 'normal', warningMessage: null };
  }, [textByteLen, limits]);

  const remaining = limits ? limits.hardLimit - textByteLen : 0;

  /** Send, and on failure put the text back for a retry. */
  const send = useCallback(
    (payload: string) => {
      const sentFrom = draftKeyRef.current;
      onSend(payload).catch((err: unknown) => {
        console.error('Failed to send message:', err);
        const description = err instanceof Error ? err.message : 'Check radio connection';
        const isRadioNoResponse =
          err instanceof Error && err.message.toLowerCase().includes(RADIO_NO_RESPONSE_SNIPPET);
        // A channel message the radio did not confirm is kept in the chat, to
        // resend from there. Typing it again would send a second one.
        const inChat = isRadioNoResponse && description.includes('stays in the chat');
        // After moving on to another conversation, the text goes in that one's draft.
        const putBack = () => {
          const add = (prev: string) => (prev.trim() ? `${payload} ${prev}` : payload);
          if (draftKeyRef.current === sentFrom) {
            textRef.current = add(textRef.current);
            setText(add);
          } else saveDraft(sentFrom, add(loadDraft(sentFrom)));
        };
        const typed = draftKeyRef.current === sentFrom ? textRef.current : loadDraft(sentFrom);
        const inTheWay = !inChat && typed.trim() !== '';
        toast.error(isRadioNoResponse ? 'Radio did not confirm send' : 'Failed to send message', {
          description,
          // The next message is being typed: adding to it unasked could send both.
          ...(inTheWay && {
            duration: Infinity,
            action: { label: 'Put text back', onClick: putBack },
          }),
        });
        if (!inChat && !inTheWay) putBack();
      });
    },
    [onSend]
  );

  const handleSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const trimmed = text.trim();
      if (!trimmed || disabled || uploading > 0) return;
      // A pasted Giphy link goes out as the short "g:<id>" payload MeshCore Open
      // clients render as a GIF — and which fits in a mesh message.
      const gifId = gifIdFromInput(trimmed);
      // Clear right away and keep typing; the message shows as queued until
      // the radio takes it.
      setText('');
      send(gifId ? `g:${gifId}` : trimmed);
    },
    [text, disabled, uploading, send]
  );

  /** Add to the end of the message, after a space. */
  const appendWord = (word: string) => {
    setText((prev) => (prev.trim() ? `${prev.trimEnd()} ${word}` : word));
    textareaRef.current?.focus();
  };

  const handleChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    const input = e.target;
    const raw = input.value;
    // Skip replacement during IME / dead-key composition to avoid garbling interim input
    if (!e.nativeEvent || (e.nativeEvent as InputEvent).isComposing) {
      setText(raw);
      return;
    }
    if (getTextReplaceEnabled()) {
      const result = applyTextReplacements(
        raw,
        input.selectionStart ?? raw.length,
        getTextReplaceMapJson()
      );
      if (result) {
        setText(result.text);
        // Schedule cursor restore after React flushes the new value
        const pos = result.cursor;
        requestAnimationFrame(() => input.setSelectionRange(pos, pos));
        return;
      }
    }
    setText(raw);
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // Enter that picks a word in a Japanese, Chinese or Korean keyboard is not
      // a send. Safari reports it after composition ended, with key code 229.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSubmit(e as unknown as FormEvent);
      }
      // Shift+Enter falls through naturally and inserts a newline
    },
    [handleSubmit]
  );

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        e.preventDefault();
        attachFiles(files);
      }
    },
    [attachFiles]
  );

  // A file dropped anywhere on the open conversation is attached, unless
  // something under the pointer already took the drop.
  // While files are dragged over the page, an overlay says a drop will attach
  // them. Enter and leave fire for every element crossed, so count them.
  const [draggingFiles, setDraggingFiles] = useState(false);
  useEffect(() => {
    if (disabled) return;
    let depth = 0;
    const hasFiles = (e: globalThis.DragEvent) => !!e.dataTransfer?.types?.includes('Files');
    const reset = () => {
      depth = 0;
      setDraggingFiles(false);
    };
    const onDragEnter = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      depth += 1;
      setDraggingFiles(true);
    };
    const onDragLeave = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) reset();
    };
    const onDragOver = (e: globalThis.DragEvent) => {
      if (!e.defaultPrevented && hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e: globalThis.DragEvent) => {
      reset();
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer?.files.length) attachFiles(e.dataTransfer.files);
    };
    document.addEventListener('dragenter', onDragEnter);
    document.addEventListener('dragleave', onDragLeave);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    return () => {
      document.removeEventListener('dragenter', onDragEnter);
      document.removeEventListener('dragleave', onDragLeave);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      reset();
    };
  }, [attachFiles, disabled]);

  /** Put text at the cursor (replacing a selection), keeping the cursor after it. */
  const insertAtCursor = useCallback((inserted: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? null;
    const end = el?.selectionEnd ?? null;
    setText((prev) => {
      if (start === null || end === null || start > prev.length) return prev + inserted;
      return prev.slice(0, start) + inserted + prev.slice(end);
    });
    if (el) {
      const at = (start ?? el.value.length) + inserted.length;
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(at, at));
    }
  }, []);

  const canSubmit = text.trim().length > 0 && uploading === 0;

  // Show counter for messages (not raw).
  // Desktop: always visible. Mobile: only show count after 100 characters.
  const showCharCounter = limits !== null;
  const showMobileCounterValue = text.length > 100;

  return (
    <form
      className="px-4 py-2.5 border-t border-border flex flex-col gap-1"
      onSubmit={handleSubmit}
      autoComplete="off"
    >
      {draggingFiles && (
        <div
          role="status"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-primary/10 p-4 backdrop-brightness-110"
        >
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary text-primary">
            <Upload className="h-10 w-10" aria-hidden="true" />
            <span className="text-lg font-semibold">Drop to attach</span>
            <span className="text-sm text-muted-foreground">
              Uploaded to {fileHost}; anyone with the link can open it
            </span>
          </div>
        </div>
      )}
      <div className="flex gap-2 items-end">
        <textarea
          ref={textareaRef}
          name="chat-message-input"
          aria-label={placeholder || 'Type a message'}
          data-lpignore="true"
          data-1p-ignore="true"
          data-bwignore="true"
          rows={1}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={placeholder || 'Type a message...'}
          disabled={disabled}
          className={cn(
            'flex-1 min-w-0 resize-none overflow-y-auto',
            'rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background',
            'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            'disabled:cursor-not-allowed disabled:opacity-50 md:text-sm'
          )}
          style={{ minHeight: '40px', maxHeight: '160px' }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files) attachFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="hidden flex-shrink-0 sm:inline-flex"
          disabled={disabled}
          aria-label={uploading > 0 ? 'Uploading attachment' : 'Attach a file'}
          title={`Attach a file (uploaded to ${fileHost}; anyone with the link can open it)`}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Paperclip className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
        <ComposerMenu
          disabled={disabled}
          busy={uploading > 0}
          maxBytes={limits?.hardLimit ?? DM_HARD_LIMIT}
          onAttach={() => fileInputRef.current?.click()}
          onInsert={(added) => {
            if (draftKeyRef.current === draftKey) appendWord(added);
          }}
          onSendPoll={send}
        />
        <EmojiMenu disabled={disabled} onPick={insertAtCursor} />
        <QuickReplyMenu replies={quickReplies} disabled={disabled} onPick={appendWord} />
        {scheduleTarget && (
          <ScheduleMessageButton
            target={scheduleTarget}
            text={text}
            // While a file uploads, its link is not in the text yet.
            disabled={limitState === 'error' || uploading > 0}
            onScheduled={() => {
              if (draftKeyRef.current === draftKey) setText('');
              else saveDraft(draftKey, '');
            }}
          />
        )}
        <Button
          type="submit"
          disabled={disabled || !canSubmit}
          aria-label="Send"
          className="flex-shrink-0 max-sm:px-3"
        >
          {/* An icon on phones: the word took room from the message box. */}
          <SendHorizontal className="h-4 w-4 sm:hidden" aria-hidden="true" />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </div>
      {showCharCounter && (
        <>
          <div className="hidden sm:flex items-center justify-end gap-2 text-xs">
            <span
              className={cn(
                'tabular-nums',
                limitState === 'error' || limitState === 'danger'
                  ? 'text-destructive font-medium'
                  : limitState === 'warning'
                    ? 'text-warning'
                    : 'text-muted-foreground'
              )}
            >
              {textByteLen}/{limits!.hardLimit}
              {remaining < 0 && ` (${remaining})`}
            </span>
            {warningMessage && (
              <span className={cn(limitState === 'error' ? 'text-destructive' : 'text-warning')}>
                — {warningMessage}
              </span>
            )}
          </div>

          {(showMobileCounterValue || warningMessage) && (
            <div className="flex sm:hidden items-center justify-end gap-2 text-xs">
              {showMobileCounterValue && (
                <span
                  className={cn(
                    'tabular-nums',
                    limitState === 'error' || limitState === 'danger'
                      ? 'text-destructive font-medium'
                      : limitState === 'warning'
                        ? 'text-warning'
                        : 'text-muted-foreground'
                  )}
                >
                  {textByteLen}/{limits!.hardLimit}
                  {remaining < 0 && ` (${remaining})`}
                </span>
              )}
              {warningMessage && (
                <span className={cn(limitState === 'error' ? 'text-destructive' : 'text-warning')}>
                  — {warningMessage}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </form>
  );
});
