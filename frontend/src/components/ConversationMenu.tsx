import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell, BellOff, Copy, Info, Mail, MailOpen, Star, StarOff, Trash2 } from 'lucide-react';

import { copyWithToast } from '../utils/copyText';
import { MenuItem, moveMenuFocus } from './MenuItem';

/** What the sidebar menu can do. The app does the work; keep this object stable. */
export interface ConversationMenuActions {
  onMarkRead: (type: 'channel' | 'contact', id: string) => void;
  onMarkUnread: (type: 'channel' | 'contact', id: string) => void;
  onToggleFavorite: (type: 'channel' | 'contact', id: string) => void;
  onToggleMute: (channelKey: string) => void;
  onOpenInfo: (type: 'channel' | 'contact', id: string) => void;
  onDelete: (type: 'channel' | 'contact', id: string) => void;
}

export interface ConversationMenuTarget {
  type: 'channel' | 'contact';
  id: string;
  name: string;
  unread: boolean;
  /** There are messages, so it can be marked unread. */
  hasMessages: boolean;
  favorite: boolean;
  muted: boolean;
  canDelete: boolean;
}

export interface ConversationMenuState {
  target: ConversationMenuTarget;
  x: number;
  y: number;
}

const MENU_MARGIN = 8;

/**
 * Right-click (or press-and-hold) menu for a sidebar row. It stays inside the
 * sidebar, which must be positioned: on a phone the sidebar is a modal drawer,
 * and anything outside it takes no taps.
 */
export function ConversationMenu({
  state,
  actions,
  onClose,
}: {
  state: ConversationMenuState;
  actions: ConversationMenuActions;
  onClose: () => void;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const area = backdropRef.current?.getBoundingClientRect();
    const menu = menuRef.current?.getBoundingClientRect();
    if (!area || !menu) return;
    const fit = (at: number, size: number, room: number) =>
      Math.max(MENU_MARGIN, Math.min(at, room - size - MENU_MARGIN));
    setPosition({
      left: fit(state.x - area.left, menu.width, area.width),
      top: fit(state.y - area.top, menu.height, area.height),
    });
  }, [state]);

  const placed = position !== null;
  useEffect(() => {
    if (placed) menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [placed]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!backdropRef.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Close the menu, not the drawer it is in.
        event.stopPropagation();
        onClose();
        return;
      }
      moveMenuFocus(menuRef.current, event);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const { type, id, name, unread, hasMessages, favorite, muted, canDelete } = state.target;
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  const icon = 'h-4 w-4';

  return (
    // Covers the list, so a tap beside the menu closes it and opens nothing.
    <div
      ref={backdropRef}
      className="absolute inset-0 z-50"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={menuRef}
        role="menu"
        aria-label={`Actions for ${name}`}
        className="absolute max-h-[calc(100%-1rem)] w-52 select-none overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        style={{
          left: position?.left ?? 0,
          top: position?.top ?? 0,
          visibility: placed ? 'visible' : 'hidden',
        }}
      >
        <div className="truncate px-3 py-1.5 text-xs text-muted-foreground" aria-hidden="true">
          {name}
        </div>
        {unread ? (
          <MenuItem
            icon={<MailOpen className={icon} />}
            onSelect={run(() => actions.onMarkRead(type, id))}
          >
            Mark as read
          </MenuItem>
        ) : (
          // A muted channel shows no unread count.
          hasMessages &&
          !muted && (
            <MenuItem
              icon={<Mail className={icon} />}
              onSelect={run(() => actions.onMarkUnread(type, id))}
            >
              Mark as unread
            </MenuItem>
          )
        )}
        <MenuItem
          icon={favorite ? <StarOff className={icon} /> : <Star className={icon} />}
          onSelect={run(() => actions.onToggleFavorite(type, id))}
        >
          {favorite ? 'Remove from favorites' : 'Add to favorites'}
        </MenuItem>
        {type === 'channel' && (
          <MenuItem
            icon={muted ? <Bell className={icon} /> : <BellOff className={icon} />}
            onSelect={run(() => actions.onToggleMute(id))}
          >
            {muted ? 'Unmute channel' : 'Mute channel'}
          </MenuItem>
        )}
        <MenuItem
          icon={<Info className={icon} />}
          onSelect={run(() => actions.onOpenInfo(type, id))}
        >
          {type === 'channel' ? 'Channel info' : 'Contact info'}
        </MenuItem>
        <MenuItem
          icon={<Copy className={icon} />}
          onSelect={run(
            () =>
              void copyWithToast(
                id,
                type === 'channel' ? 'Channel key copied' : 'Public key copied'
              )
          )}
        >
          {type === 'channel' ? 'Copy channel key' : 'Copy public key'}
        </MenuItem>
        {canDelete && (
          <MenuItem
            icon={<Trash2 className={icon} />}
            destructive
            onSelect={run(() => actions.onDelete(type, id))}
          >
            Delete…
          </MenuItem>
        )}
      </div>
    </div>
  );
}
