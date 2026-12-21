import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { findPreviewLink } from '../components/LinkPreviewCard';
import { renderTextWithMentions } from '../components/MessageList';
import { FileHostSetting } from '../components/settings/FileHostSetting';
import { noteUploaded, setFileHost } from '../stores/fileHostStore';
import type { FileHost } from '../types';

vi.mock('../components/ui/sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const HOST: FileHost = {
  upload_url: 'https://up.example.com/',
  field: 'file',
  authorization: '',
  origins: [],
};
const LINK = 'https://files.example.com/a.png';

afterEach(() => act(() => setFileHost(undefined)));

describe('a file host of your own', () => {
  it('shows pictures from where uploads ended up, and from nowhere else', () => {
    render(<>{renderTextWithMentions(`${LINK} https://other.example.com/b.png`)}</>);
    expect(screen.queryByRole('img')).toBeNull();
    act(() => noteUploaded(LINK));
    expect(screen.queryByRole('img')).toBeNull(); // still on qu.ax

    act(() => setFileHost(HOST));
    act(() => noteUploaded(LINK));
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      `./api/attachments/hosted?url=${encodeURIComponent(LINK)}`
    );
    expect(findPreviewLink(LINK)).toBeNull();
    // Not a picture: only the link stays.
    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('link', { name: LINK })).toBeInTheDocument();
  });

  it('is saved as a whole, and qu.ax is one choice away', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<FileHostSetting onSave={onSave} />);
    expect(screen.queryByLabelText('Upload address')).toBeNull();
    fireEvent.change(screen.getByLabelText('Upload files to'), { target: { value: 'own' } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Upload address'), {
      target: { value: HOST.upload_url },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(HOST));

    rerender(<FileHostSetting host={HOST} onSave={onSave} />);
    await waitFor(() => expect(screen.getByLabelText('Upload files to')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Upload files to'), { target: { value: 'quax' } });
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ upload_url: '' }))
    );
  });
});
