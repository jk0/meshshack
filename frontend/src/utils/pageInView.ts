/**
 * A phone or tablet: no mouse, and one app on screen at a time. There
 * hasFocus() can stay false after opening the app until something is tapped.
 */
function isTouchOnly(): boolean {
  return window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches ?? false;
}

/** The page is on screen in the window being used, so new messages in it are being read. */
export function isPageInView(): boolean {
  return document.visibilityState === 'visible' && (document.hasFocus() || isTouchOnly());
}
