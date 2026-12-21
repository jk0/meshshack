/**
 * A tapped notification opens `#channel/<key>/?from=<message id>`, or `?reply=`
 * for its Reply button (public/sw.js). The part after the key is otherwise a
 * display name, always URL-encoded, so a name can never look like this.
 */
const PATTERN = /^(#(?:channel|contact)\/[^/]+)\/\?(from|reply)=(\d+)$/;

export interface NotificationTap {
  messageId: number;
  /** The Reply button: start the reply right away instead of offering it. */
  replyNow: boolean;
  /** The conversation's own hash. */
  conversationHash: string;
}

export function parseNotificationTap(hash: string = window.location.hash): NotificationTap | null {
  const match = PATTERN.exec(hash);
  if (!match) return null;
  const messageId = Number(match[3]);
  if (!Number.isSafeInteger(messageId) || messageId <= 0) return null;
  return { messageId, replyNow: match[2] === 'reply', conversationHash: match[1] };
}
