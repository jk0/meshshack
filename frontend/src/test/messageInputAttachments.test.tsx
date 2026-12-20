import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageInput, type MessageInputHandle } from '../components/MessageInput';
import { toast } from '../components/ui/sonner';
import { api } from '../api';
import { isInlineImageUrl, renderTextWithMentions } from '../components/MessageList';

vi.mock('../components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../api', () => ({
  api: { uploadAttachment: vi.fn() },
}));

const upload = api.uploadAttachment as unknown as ReturnType<typeof vi.fn>;

function renderInput(onSend = vi.fn().mockResolvedValue(undefined)) {
  render(
    <MessageInput
      onSend={onSend}
      disabled={false}
      conversationType="channel"
      senderName="Me"
      draftKey="channel-attach"
      placeholder="Type a message..."
    />
  );
  return {
    onSend,
    input: screen.getByPlaceholderText('Type a message...') as HTMLTextAreaElement,
    send: screen.getByRole('button', { name: /send/i }) as HTMLButtonElement,
  };
}

function photo(name = 'photo.jpg') {
  return new File(['jpeg'], name, { type: 'image/jpeg' });
}

describe('MessageInput attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('uploads a picked file and adds its link after the typed text', async () => {
    let finish: (v: { url: string; size: number }) => void = () => {};
    upload.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { input, send } = renderInput();
    fireEvent.change(input, { target: { value: 'look' } });

    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = photo();
    fireEvent.change(picker, { target: { files: [file] } });

    expect(upload).toHaveBeenCalledWith(file);
    expect(screen.getByRole('button', { name: 'Uploading attachment' })).toBeTruthy();
    expect(send.disabled).toBe(true);

    await act(async () => finish({ url: 'https://files.catbox.moe/ab12cd.jpg', size: 4 }));

    expect(input.value).toBe('look https://files.catbox.moe/ab12cd.jpg');
    expect(send.disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Attach a file' })).toBeTruthy();
  });

  it('uploads a pasted image', async () => {
    upload.mockResolvedValue({ url: 'https://files.catbox.moe/zz.png', size: 4 });
    const { input } = renderInput();

    fireEvent.paste(input, { clipboardData: { files: [photo('paste.png')] } });

    await waitFor(() => expect(input.value).toBe('https://files.catbox.moe/zz.png'));
  });

  it('uploads a file dropped on the page', async () => {
    upload.mockResolvedValue({ url: 'https://files.catbox.moe/dd.pdf', size: 4 });
    const { input } = renderInput();

    const file = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } });

    await waitFor(() => expect(input.value).toBe('https://files.catbox.moe/dd.pdf'));
    expect(upload).toHaveBeenCalledWith(file);
  });

  it('says so when an upload fails and leaves the text alone', async () => {
    upload.mockRejectedValue(new Error('catbox.moe refused the upload'));
    const { input } = renderInput();
    fireEvent.change(input, { target: { value: 'hi' } });

    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [photo()] } });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not upload photo.jpg', {
        description: 'catbox.moe refused the upload',
      })
    );
    expect(input.value).toBe('hi');
  });
});

describe('isInlineImageUrl', () => {
  it('shows only image links on the attachment host', () => {
    expect(isInlineImageUrl('https://files.catbox.moe/ab12cd.jpg')).toBe(true);
    expect(isInlineImageUrl('https://files.catbox.moe/ab12cd.WEBP')).toBe(true);
    expect(isInlineImageUrl('https://files.catbox.moe/ab12cd.pdf')).toBe(false);
    expect(isInlineImageUrl('http://files.catbox.moe/ab12cd.jpg')).toBe(false);
    expect(isInlineImageUrl('https://example.com/ab12cd.jpg')).toBe(false);
    expect(isInlineImageUrl('https://files.catbox.moe.evil.com/a.jpg')).toBe(false);
  });
});

describe('attachment links in messages', () => {
  it('draws a catbox image under its link, and only a link for other files', () => {
    render(
      <div>
        {renderTextWithMentions(
          'look https://files.catbox.moe/ab12cd.jpg and https://files.catbox.moe/x.pdf'
        )}
      </div>
    );

    const img = screen.getByRole('img', { name: 'Attached image' }) as HTMLImageElement;
    expect(img.src).toBe('https://files.catbox.moe/ab12cd.jpg');
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'https://files.catbox.moe/x.pdf' })).toBeTruthy();
  });
});

describe('MessageInput replyTo', () => {
  it('starts the message with the mention once, keeping typed text', () => {
    const ref = createRef<MessageInputHandle>();
    render(
      <MessageInput
        ref={ref}
        onSend={vi.fn()}
        disabled={false}
        conversationType="channel"
        draftKey="channel-reply"
        placeholder="Type a message..."
      />
    );
    const input = screen.getByPlaceholderText('Type a message...') as HTMLTextAreaElement;

    act(() => ref.current?.replyTo('Bob'));
    expect(input.value).toBe('@[Bob] ');
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: '  see you there' } });
    act(() => ref.current?.replyTo('Alice'));
    expect(input.value).toBe('@[Alice] see you there');

    act(() => ref.current?.replyTo('Alice'));
    expect(input.value).toBe('@[Alice] see you there');
  });
});
