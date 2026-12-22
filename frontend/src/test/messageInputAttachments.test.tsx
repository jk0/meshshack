import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageInput, type MessageInputHandle } from '../components/MessageInput';
import { toast } from '../components/ui/sonner';
import { api } from '../api';
import { renderTextWithMentions } from '../components/MessageList';
import { attachmentPictureSrc } from '../utils/attachmentLink';

vi.mock('../components/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../api', () => ({
  api: { uploadAttachment: vi.fn(), getAttachmentInfo: vi.fn().mockRejectedValue(new Error('x')) },
}));

// Redrawing pictures has its own tests; jsdom cannot do it.
vi.mock('../utils/prepareAttachment', () => ({
  prepareAttachment: vi.fn(async (file: File) => file),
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
      scheduleTarget={{ type: 'channel', key: 'AB'.repeat(16) }}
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
    const { input, send, onSend } = renderInput();
    fireEvent.change(input, { target: { value: 'look' } });

    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = photo();
    fireEvent.change(picker, { target: { files: [file] } });

    await waitFor(() => expect(upload).toHaveBeenCalledWith(file));
    expect(screen.getByRole('button', { name: 'Uploading attachment' })).toBeTruthy();
    expect(send.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Schedule message' })).toBeDisabled();
    // Enter waits as well: the message would go out without its link.
    fireEvent.submit(input.closest('form')!);
    expect(onSend).not.toHaveBeenCalled();
    expect(input.value).toBe('look');

    await act(async () => finish({ url: 'https://qu.ax/Ab12c', size: 4 }));

    expect(input.value).toBe('look https://qu.ax/Ab12c');
    expect(send.disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Schedule message' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Attach a file' })).toBeTruthy();
  });

  it('uploads a pasted image', async () => {
    upload.mockResolvedValue({ url: 'https://qu.ax/Zz9', size: 4 });
    const { input } = renderInput();

    fireEvent.paste(input, { clipboardData: { files: [photo('paste.png')] } });

    await waitFor(() => expect(input.value).toBe('https://qu.ax/Zz9'));
  });

  it('uploads a file dropped on the page', async () => {
    upload.mockResolvedValue({ url: 'https://qu.ax/Dd7', size: 4 });
    const { input } = renderInput();

    const file = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } });

    await waitFor(() => expect(input.value).toBe('https://qu.ax/Dd7'));
    expect(upload).toHaveBeenCalledWith(file);
  });

  it('says so when an upload fails and leaves the text alone', async () => {
    upload.mockRejectedValue(new Error('qu.ax refused the upload'));
    const { input } = renderInput();
    fireEvent.change(input, { target: { value: 'hi' } });

    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [photo()] } });

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not upload photo.jpg', {
        description: 'qu.ax refused the upload',
      })
    );
    expect(input.value).toBe('hi');
  });
});

describe('attachmentPictureSrc', () => {
  it('loads qu.ax links through the server and ignores every other link', () => {
    expect(attachmentPictureSrc('https://qu.ax/UjhuW')).toBe('./api/attachments/qu.ax/UjhuW');
    expect(attachmentPictureSrc('http://qu.ax/UjhuW')).toBeNull();
    expect(attachmentPictureSrc('https://qu.ax/x/UjhuW.png')).toBeNull();
    expect(attachmentPictureSrc('https://qu.ax.evil.com/UjhuW')).toBeNull();
    expect(attachmentPictureSrc('https://example.com/UjhuW.jpg')).toBeNull();
    expect(attachmentPictureSrc('https://files.catbox.moe/ab12cd.jpg')).toBeNull();
  });
});

describe('attachment links in messages', () => {
  it('shows a picture under a qu.ax link, and removes it when the file is not one', () => {
    render(
      <div>
        {renderTextWithMentions(
          'look https://qu.ax/Ab12c and https://qu.ax/Doc99 and https://example.com/a.png'
        )}
      </div>
    );

    const imgs = screen.getAllByRole('img', { name: 'Attached image' }) as HTMLImageElement[];
    expect(imgs.map((img) => img.getAttribute('src'))).toEqual([
      './api/attachments/qu.ax/Ab12c',
      './api/attachments/qu.ax/Doc99',
    ]);

    // The server answers 404 for a file that is not a picture.
    fireEvent.error(imgs[1]);

    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'https://qu.ax/Doc99' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'https://example.com/a.png' })).toBeTruthy();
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

describe('MessageInput drop overlay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  function drag(type: 'dragEnter' | 'dragLeave' | 'drop', target: Element, files: File[] = []) {
    fireEvent[type](target, { dataTransfer: { types: ['Files'], files } });
  }

  it('shows while files are dragged over the page and goes away on leave or drop', async () => {
    upload.mockResolvedValue({ url: 'https://qu.ax/Ov3r', size: 4 });
    const { input } = renderInput();
    expect(screen.queryByText('Drop to attach')).toBeNull();

    drag('dragEnter', document.body);
    drag('dragEnter', input); // crossing into a child element
    expect(screen.getByText('Drop to attach')).toBeTruthy();

    drag('dragLeave', document.body); // still over the input
    expect(screen.getByText('Drop to attach')).toBeTruthy();
    drag('dragLeave', input);
    expect(screen.queryByText('Drop to attach')).toBeNull();

    drag('dragEnter', document.body);
    expect(screen.getByText('Drop to attach')).toBeTruthy();
    drag('drop', document.body, [photo()]);
    expect(screen.queryByText('Drop to attach')).toBeNull();
    await waitFor(() => expect(input.value).toBe('https://qu.ax/Ov3r'));
  });

  it('ignores dragging text, not files', () => {
    renderInput();

    fireEvent.dragEnter(document.body, { dataTransfer: { types: ['text/plain'], files: [] } });

    expect(screen.queryByText('Drop to attach')).toBeNull();
  });
});
