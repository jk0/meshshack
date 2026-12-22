import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Sidebar } from '../components/Sidebar';
import type { Channel, Contact } from '../types';
import { getStateKey } from '../utils/conversationState';
import { PUBLIC_CHANNEL_KEY } from '../utils/publicChannel';

const OPS = 'CC'.repeat(16);
const ALICE = '11'.repeat(32);

const channel = (key: string, name: string, extra: Partial<Channel> = {}): Channel => ({
  key,
  name,
  is_hashtag: false,
  on_radio: false,
  last_read_at: null,
  favorite: false,
  muted: false,
  ...extra,
});

const alice = {
  public_key: ALICE,
  name: 'Alice',
  type: 1,
  flags: 0,
  direct_path: null,
  direct_path_len: -1,
  direct_path_hash_mode: 0,
  last_advert: null,
  lat: null,
  lon: null,
  last_seen: null,
  on_radio: false,
  favorite: true,
  last_contacted: null,
  last_read_at: null,
  first_seen: null,
} as Contact;

function setup({
  unread = {},
  ops = {},
}: { unread?: Record<string, number>; ops?: Partial<Channel> } = {}) {
  const actions = {
    onMarkRead: vi.fn(),
    onMarkUnread: vi.fn(),
    onToggleFavorite: vi.fn(),
    onToggleMute: vi.fn(),
    onOpenInfo: vi.fn(),
    onDelete: vi.fn(),
  };
  const onSelectConversation = vi.fn();
  render(
    <Sidebar
      contacts={[alice]}
      channels={[channel(PUBLIC_CHANNEL_KEY, 'Public'), channel(OPS, '#ops', ops)]}
      activeConversation={null}
      onSelectConversation={onSelectConversation}
      onNewMessage={vi.fn()}
      lastMessageTimes={{
        [getStateKey('channel', OPS)]: 1000,
        [getStateKey('contact', ALICE)]: 1000,
      }}
      unreadCounts={unread}
      mentions={{}}
      showCracker={false}
      crackerRunning={false}
      onToggleCracker={vi.fn()}
      onMarkAllRead={vi.fn()}
      menuActions={actions}
    />
  );
  return { actions, onSelectConversation };
}

const row = (name: string) => screen.getByText(name).closest<HTMLElement>('[role="button"]')!;
const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('sidebar row menu', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('marks a read channel unread on right-click', async () => {
    const { actions, onSelectConversation } = setup();
    fireEvent.contextMenu(row('#ops'));
    expect(items()).toEqual([
      'Mark as unread',
      'Add to favorites',
      'Mute channel',
      'Channel info',
      'Copy channel key',
      'Delete…',
    ]);

    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark as unread' }));
    expect(actions.onMarkUnread).toHaveBeenCalledWith('channel', OPS);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onSelectConversation).not.toHaveBeenCalled();
  });

  it('offers a contact with unread messages "Mark as read", and no mute', async () => {
    const { actions } = setup({ unread: { [getStateKey('contact', ALICE)]: 2 } });
    fireEvent.contextMenu(row('Alice'));
    expect(items()).toEqual([
      'Mark as read',
      'Remove from favorites',
      'Contact info',
      'Copy public key',
      'Delete…',
    ]);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark as read' }));
    expect(actions.onMarkRead).toHaveBeenCalledWith('contact', ALICE);
  });

  it('leaves out what does not apply', () => {
    // Public cannot be deleted, and has no messages here to mark unread.
    setup({ ops: { muted: true } });
    fireEvent.contextMenu(row('Public'));
    expect(items()).toEqual([
      'Add to favorites',
      'Mute channel',
      'Channel info',
      'Copy channel key',
    ]);
    fireEvent.contextMenu(row('#ops'));
    expect(items()[1]).toBe('Unmute channel');
    expect(items()).not.toContain('Mark as unread');
  });

  it('opens on press-and-hold without opening the chat, and not while scrolling', () => {
    vi.useFakeTimers();
    setup();
    const target = row('#ops');

    fireEvent.touchStart(target, { touches: [{ clientX: 10, clientY: 10 }] });
    fireEvent.touchMove(target, { touches: [{ clientX: 10, clientY: 60 }] });
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    // A plain tap still clicks: false here means the click was cancelled.
    expect(fireEvent.touchEnd(target)).toBe(true);

    fireEvent.touchStart(target, { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(fireEvent.touchEnd(target)).toBe(false);
  });

  it('closes on Escape without passing the key on, and on a click beside it', async () => {
    const onKeyDown = vi.fn();
    document.addEventListener('keydown', onKeyDown);
    const { onSelectConversation } = setup();
    fireEvent.contextMenu(row('#ops'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onKeyDown).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onKeyDown);

    fireEvent.contextMenu(row('#ops'));
    await userEvent.click(screen.getByRole('menu').parentElement!);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(onSelectConversation).not.toHaveBeenCalled();
  });
});
