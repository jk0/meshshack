import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** One row of a right-click (or press-and-hold) menu. */
export function MenuItem({
  icon,
  children,
  destructive,
  onSelect,
}: {
  icon: ReactNode;
  children: ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(
        'flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent sm:py-1.5',
        destructive && 'text-destructive'
      )}
      onClick={onSelect}
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
        {icon}
      </span>
      {children}
    </button>
  );
}

/** Move the focus through a menu's items with the up and down arrow keys. */
export function moveMenuFocus(menu: HTMLElement | null, event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const items = Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  if (items.length === 0) return;
  event.preventDefault();
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  items[(current + step + items.length) % items.length].focus();
}
