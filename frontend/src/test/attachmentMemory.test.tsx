import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { renderTextWithMentions } from '../components/MessageList';

describe('attachments shown before', () => {
  beforeEach(() => localStorage.clear());

  it('draws a file card at once the next time, without asking again', async () => {
    const info = vi
      .spyOn(api, 'getAttachmentInfo')
      .mockResolvedValue({ name: 'map.pdf', size: '217 KB' });
    const chat = <div>{renderTextWithMentions('see https://qu.ax/Doc1')}</div>;
    const first = render(chat);
    fireEvent.error(screen.getByRole('img', { name: 'Attached image' }));
    expect(await screen.findByText('map.pdf')).toBeInTheDocument();
    first.unmount();

    render(chat);
    expect(screen.getByText('map.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Attached image' })).not.toBeInTheDocument();
    expect(info).toHaveBeenCalledTimes(1);
  });

  it('keeps the room for a picture before it has loaded', () => {
    const chat = <div>{renderTextWithMentions('see https://qu.ax/Pic1')}</div>;
    const first = render(chat);
    const img = screen.getByRole('img', { name: 'Attached image' });
    expect(img.style.width).toBe('');
    Object.defineProperty(img, 'naturalWidth', { value: 4000 });
    Object.defineProperty(img, 'naturalHeight', { value: 2000 });
    fireEvent.load(img);
    first.unmount();

    render(chat);
    // 256 px high at most, so twice that wide.
    expect(screen.getByRole('img', { name: 'Attached image' })).toHaveStyle({ width: '512px' });
  });

  it('remembers after the app starts again, and ignores damaged entries', async () => {
    localStorage.setItem(
      'meshshack-attachments',
      JSON.stringify([['a', { name: 'x.zip', size: '1 KB' }], ['b', { width: 0 }], ['c', null], 7])
    );
    vi.resetModules();
    const { knownAttachments } = await import('../utils/attachmentMemory');
    expect(knownAttachments.get('a')).toEqual({ name: 'x.zip', size: '1 KB' });
    expect(knownAttachments.get('b')).toBeUndefined();
    expect(knownAttachments.get('c')).toBeUndefined();
  });
});
