/**
 * Photos and videos carry hidden details, often where they were taken, and
 * attachment links are public. Redrawing a picture keeps only what it looks
 * like, and shrinks it to a size that loads fast. Videos have those details
 * blanked (see cleanVideo.ts). Other files are left as they are.
 */

import { cleanVideo, isCleanableVideo } from './cleanVideo';

export const MAX_PICTURE_SIDE = 2560;
const QUALITY = 0.88;

const PICTURE_NAME = /\.(jpe?g|png|webp|heic|heif|avif|tiff?|bmp|dng)$/i;
const LEFT_ALONE = new Set(['image/gif', 'image/svg+xml']);

function isPicture(file: File): boolean {
  if (LEFT_ALONE.has(file.type)) return false;
  return file.type.startsWith('image/') || PICTURE_NAME.test(file.name);
}

/** An animated PNG or WebP would lose its animation; cameras do not make them. */
async function isAnimated(file: File): Promise<boolean> {
  const marker =
    file.type === 'image/png' ? 'acTL' : file.type === 'image/webp' ? 'ANIM' : undefined;
  if (!marker) return false;
  const head = new TextDecoder('latin1').decode(await file.slice(0, 4096).arrayBuffer());
  return head.includes(marker);
}

async function loadPicture(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    // An <img> applies the photo's rotation, which goes with the hidden details.
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function prepareAttachment(file: File): Promise<File> {
  if (isCleanableVideo(file)) {
    try {
      return await cleanVideo(file);
    } catch (err) {
      console.warn('Could not clean video', err);
      throw new Error(
        'Its hidden details, such as location, could not be removed, so it was not uploaded.'
      );
    }
  }
  if (!isPicture(file) || (await isAnimated(file))) return file;

  // Never fall back to the original: it may say where the photo was taken.
  const failed = () =>
    new Error(
      'This browser cannot open the picture to remove its hidden details, such as location. Convert it to JPEG or PNG first.'
    );

  let image: HTMLImageElement;
  try {
    image = await loadPicture(file);
  } catch {
    throw failed();
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) throw failed();

  const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw failed();

  // PNG and WebP can be see-through, which JPEG cannot.
  const type = file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';
  if (type === 'image/jpeg') {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  if (!blob) throw failed();
  // Safari writes PNG when asked for WebP, so name it after what came out.
  const name = `${file.name.replace(/\.[^.]*$/, '') || 'picture'}.${EXTENSIONS[blob.type] ?? 'png'}`;
  return new File([blob], name, { type: blob.type });
}
