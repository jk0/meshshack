import { DeviceCache } from './deviceCache';

/** What an attachment turned out to be: a picture's size in pixels, or a file's name and size. */
export type KnownAttachment = { width: number; height: number } | { name: string; size: string };

/** An uploaded file never changes, so what is known about one stays true. */
export const knownAttachments = new DeviceCache<KnownAttachment>(
  'meshshack-attachments',
  300,
  (value) => {
    const known = value as Record<string, unknown> | null;
    return (
      (typeof known?.name === 'string' && typeof known.size === 'string') ||
      (Number(known?.width) > 0 && Number(known?.height) > 0)
    );
  }
);
