import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, type Contact } from '../types';

export interface AppBadgeInput {
  unreadCounts: Record<string, number>;
  mentions: Record<string, boolean>;
  contacts: Contact[];
  pushConversations: string[];
  /** "Notify me of mentions and DMs". */
  pushMentions: boolean;
}

/**
 * The number on the app's icon: unread messages that can notify. Same rule as
 * `get_badge_count` on the server (app/push/badge.py); keep the two in step.
 */
export function getAppBadgeCount({
  unreadCounts,
  mentions,
  contacts,
  pushConversations,
  pushMentions,
}: AppBadgeInput): number {
  const pushed = new Set(pushConversations);
  let total = 0;
  for (const [stateKey, count] of Object.entries(unreadCounts)) {
    if (pushed.has(stateKey)) {
      total += count;
    } else if (pushMentions && count > 0) {
      const isDm = stateKey.startsWith('contact-');
      const type = isDm
        ? contacts.find((c) => `contact-${c.public_key}` === stateKey)?.type
        : undefined;
      if (type === CONTACT_TYPE_REPEATER) continue;
      if (isDm && type !== CONTACT_TYPE_ROOM) total += count;
      else if (mentions[stateKey]) total += 1;
    }
  }
  return total;
}
