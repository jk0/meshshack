/** Links to one message: `#message/<id>` opens its conversation scrolled to it. */

const MESSAGE_HASH = /^#message\/(\d+)$/;

export function messageLinkUrl(messageId: number, location: Location = window.location): string {
  return `${location.origin}${location.pathname}${location.search}#message/${messageId}`;
}

export function parseHashMessageId(hash: string = window.location.hash): number | null {
  const match = MESSAGE_HASH.exec(hash);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
