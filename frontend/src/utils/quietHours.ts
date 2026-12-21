import type { Contact, Message, QuietHours } from '../types';

function minutes(clock: string): number {
  const [hours, mins] = clock.split(':').map(Number);
  return hours * 60 + mins;
}

/** Whether `now` falls in the quiet window, in the schedule's own time zone. */
export function isQuiet(quiet: QuietHours | undefined, now = new Date()): boolean {
  if (!quiet?.enabled) return false;
  let clock: string;
  try {
    clock = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: quiet.timezone,
    }).format(now);
  } catch {
    return false;
  }
  const minute = minutes(clock);
  const start = minutes(quiet.start);
  const end = minutes(quiet.end);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** Same rule as `holds_message` in app/services/quiet_hours.py. */
export function quietHoursHold(
  quiet: QuietHours | undefined,
  msg: Pick<Message, 'type' | 'conversation_key' | 'sender_key' | 'sender_name'>,
  contacts: readonly Pick<Contact, 'public_key' | 'name' | 'favorite'>[],
  kind: 'dm' | 'mention' | null,
  now = new Date()
): boolean {
  if (!quiet || !isQuiet(quiet, now)) return false;
  if (kind === 'dm' && quiet.allow_dms) return false;
  if (kind === 'mention' && quiet.allow_mentions) return false;
  if (!quiet.allow_favorites) return true;
  const sender = (
    msg.sender_key || (msg.type === 'PRIV' ? msg.conversation_key : '')
  ).toLowerCase();
  return !contacts.some(
    (c) =>
      c.favorite &&
      (sender
        ? c.public_key.toLowerCase().startsWith(sender)
        : !!msg.sender_name && c.name === msg.sender_name)
  );
}
