import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ScheduleMessageButton, ScheduledMessagesStrip } from '../components/ScheduleMessage';

const { api } = vi.hoisted(() => ({
  api: {
    getScheduledMessages: vi.fn(),
    createScheduledMessage: vi.fn(),
    deleteScheduledMessage: vi.fn(),
  },
}));
vi.mock('../api', () => ({ api }));
vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const target = { type: 'channel' as const, key: 'AB'.repeat(16) };

describe('scheduled messages', () => {
  it('schedules the typed message and clears the box', async () => {
    api.getScheduledMessages.mockResolvedValue([]);
    api.createScheduledMessage.mockResolvedValue({ id: 1 });
    const onScheduled = vi.fn();
    render(
      <ScheduleMessageButton target={target} text=" Net check-in " onScheduled={onScheduled} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }));
    fireEvent.change(screen.getByLabelText('Repeat'), { target: { value: 'weekly' } });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));

    await waitFor(() => expect(onScheduled).toHaveBeenCalled());
    const body = api.createScheduledMessage.mock.calls[0][0];
    expect(body).toMatchObject({
      conversation_type: 'channel',
      conversation_key: target.key,
      text: 'Net check-in',
      repeat: 'weekly',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(body.send_at).toBeGreaterThan(Date.now() / 1000);
  });

  it('can wait until a person is next heard', async () => {
    api.getScheduledMessages.mockResolvedValue([]);
    api.createScheduledMessage.mockClear();
    api.createScheduledMessage.mockResolvedValue({ id: 2 });
    const person = { type: 'contact' as const, key: 'ab'.repeat(32), canWait: true };
    render(<ScheduleMessageButton target={person} text="Call me" onScheduled={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }));
    fireEvent.change(screen.getByLabelText('Send'), { target: { value: 'heard' } });
    expect(screen.queryByLabelText('Repeat')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    await waitFor(() =>
      expect(api.createScheduledMessage).toHaveBeenCalledWith({
        conversation_type: 'contact',
        conversation_key: person.key,
        text: 'Call me',
        when_heard: true,
        repeat: 'once',
      })
    );
  });

  it('waits, even when already open, while the text is not ready', () => {
    const props = { target, text: 'look', onScheduled: vi.fn() };
    const { rerender } = render(<ScheduleMessageButton {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Schedule message' }));
    rerender(<ScheduleMessageButton {...props} disabled />);
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  it('is unavailable until there is text', () => {
    render(<ScheduleMessageButton target={target} text="  " onScheduled={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Schedule message' })).toBeDisabled();
  });

  it('lists this conversation’s scheduled messages and cancels one', async () => {
    const item = {
      id: 7,
      conversation_type: 'channel',
      conversation_key: target.key,
      text: 'Net check-in',
      next_at: 1_900_000_000,
      repeat: 'weekly',
      created_at: 1,
      last_sent_at: null,
      last_error: null,
    };
    api.getScheduledMessages.mockResolvedValue([
      item,
      { ...item, id: 8, conversation_key: 'CD'.repeat(16), text: 'Elsewhere' },
    ]);
    api.deleteScheduledMessage.mockResolvedValue({ status: 'ok' });
    render(<ScheduledMessagesStrip target={target} />);

    expect(await screen.findByText('Net check-in')).toBeInTheDocument();
    expect(screen.queryByText('Elsewhere')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel scheduled message: Net check-in' }));
    await waitFor(() => expect(api.deleteScheduledMessage).toHaveBeenCalledWith(7));
  });
});
