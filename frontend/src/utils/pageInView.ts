/** The page is on screen in the window being used, so new messages in it are being read. */
export function isPageInView(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}
