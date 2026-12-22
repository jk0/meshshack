/** Pictures the chat has shown, newest last. */
const kept = new Map<string, HTMLImageElement>();
const MAX_KEPT = 40;

/**
 * Hold on to a loaded picture. The browser may drop one that is no longer on the
 * page, and then loads it again each time its conversation is opened.
 */
export function keepPicture(src: string): void {
  let picture = kept.get(src);
  if (picture) {
    kept.delete(src);
  } else {
    picture = new Image();
    picture.src = src;
  }
  kept.set(src, picture);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
}
