import { useCallback, useEffect, useRef, type MouseEvent, type TouchEvent } from 'react';

/** Hold this long on a touchscreen to open a menu. */
const LONG_PRESS_MS = 500;
/** A touch that moves farther than this is a scroll, not a long press. */
const LONG_PRESS_SLOP_PX = 10;

/**
 * Handlers that open a menu on right-click, or on press-and-hold: iOS Safari
 * never fires contextmenu for touch, so the press is timed here.
 *
 * One hook serves any number of elements: `const menuOn = useLongPress()`, then
 * `<div {...menuOn((x, y) => open(item, x, y))}>`.
 */
export function useLongPress() {
  const pressRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    x: number;
    y: number;
    fired: boolean;
  } | null>(null);

  const cancel = useCallback(() => {
    if (pressRef.current) clearTimeout(pressRef.current.timer);
    pressRef.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  return useCallback(
    (onOpen: (x: number, y: number) => void) => ({
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        // Leave the browser's own menu for copying a text selection.
        const selection = window.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          event.currentTarget.contains(selection.anchorNode)
        ) {
          return;
        }
        event.preventDefault();
        const press = pressRef.current;
        if (press) {
          // Android fires this during the same press.
          clearTimeout(press.timer);
          if (press.fired) return;
          press.fired = true;
        }
        onOpen(event.clientX, event.clientY);
      },
      onTouchStart: (event: TouchEvent<HTMLElement>) => {
        cancel();
        if (event.touches.length !== 1) return;
        const { clientX: x, clientY: y } = event.touches[0];
        const press = {
          x,
          y,
          fired: false,
          timer: setTimeout(() => {
            press.fired = true;
            onOpen(x, y);
          }, LONG_PRESS_MS),
        };
        pressRef.current = press;
      },
      onTouchMove: (event: TouchEvent<HTMLElement>) => {
        const press = pressRef.current;
        if (!press || press.fired) return;
        const touch = event.touches[0];
        if (
          Math.abs(touch.clientX - press.x) > LONG_PRESS_SLOP_PX ||
          Math.abs(touch.clientY - press.y) > LONG_PRESS_SLOP_PX
        ) {
          cancel();
        }
      },
      onTouchEnd: (event: TouchEvent<HTMLElement>) => {
        // Lifting the finger would otherwise also click what is under it.
        if (pressRef.current?.fired) event.preventDefault();
        cancel();
      },
      onTouchCancel: cancel,
    }),
    [cancel]
  );
}
