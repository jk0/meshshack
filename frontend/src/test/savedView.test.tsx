import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { SavedView } from '../components/SavedView';
import { setMessageSaved, syncSavedMessages } from '../stores/savedMessagesStore';
import type { Message } from '../types';

vi.mock('../api', () => ({
  api: { getSavedMessages: vi.fn(), getSavedMessageIds: vi.fn(), setMessageSaved: vi.fn() },
  isAbortError: () => false,
}));
vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const saved = (id: number, text: string) =>
  ({
    id,
    type: 'CHAN',
    conversation_key: 'ABC',
    text: `Al: ${text}`,
    sender_name: 'Al',
    received_at: id,
    outgoing: false,
  }) as Message;

describe('SavedView', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(api.getSavedMessageIds).mockResolvedValue([1, 2]);
    vi.mocked(api.getSavedMessages).mockResolvedValue([saved(2, 'two'), saved(1, 'one')]);
    vi.mocked(api.setMessageSaved).mockResolvedValue({ saved: false });
    await syncSavedMessages();
  });

  it('lists, opens and removes saved messages, and picks up new ones', async () => {
    const onNavigate = vi.fn();
    render(
      <SavedView contacts={[]} channels={[]} myName={null} onNavigateToMessage={onNavigate} />
    );

    fireEvent.click(await screen.findByText('one'));
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove from saved' })[0]);
    await waitFor(() => expect(screen.queryByText('two')).toBeNull());
    expect(api.setMessageSaved).toHaveBeenCalledWith(2, false);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(api.getSavedMessages).toHaveBeenCalledTimes(1);

    vi.mocked(api.getSavedMessages).mockResolvedValue([saved(3, 'three'), saved(1, 'one')]);
    act(() => setMessageSaved(3, true));
    expect(await screen.findByText('three')).toBeInTheDocument();
  });
});
