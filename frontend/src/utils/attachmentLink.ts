// Files on the attachment host (qu.ax) show in the chat. qu.ax serves a
// picture only to its own pages, so the server fetches it; the reader's
// browser never contacts qu.ax, or any host a sender picked.
const ATTACHMENT_LINK_PATTERN = /^https:\/\/qu\.ax\/([A-Za-z0-9]{1,32})$/;

/** Where the chat loads the picture for an attachment link, or null. */
export function attachmentPictureSrc(url: string): string | null {
  const match = ATTACHMENT_LINK_PATTERN.exec(url);
  return match ? `./api/attachments/qu.ax/${match[1]}` : null;
}
