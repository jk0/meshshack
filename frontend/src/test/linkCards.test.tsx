import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { findPreviewLink, LinkPreviewCard } from '../components/LinkPreviewCard';
import { renderTextWithMentions } from '../components/MessageList';

vi.mock('../api', () => ({
  api: { getAttachmentInfo: vi.fn(), getLinkPreview: vi.fn() },
}));

describe('attached files', () => {
  it('show a card with name and size when the link is not a picture', async () => {
    vi.mocked(api.getAttachmentInfo).mockResolvedValue({ name: 'map.pdf', size: '2 MB' });
    render(<div>{renderTextWithMentions('see https://qu.ax/DocAb')}</div>);
    fireEvent.error(screen.getByAltText('Attached image'));
    expect(await screen.findByText('map.pdf')).toBeInTheDocument();
    expect(api.getAttachmentInfo).toHaveBeenCalledWith('DocAb');
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://qu.ax/DocAb');
  });

  it('keep the plain link when nothing is known', async () => {
    vi.mocked(api.getAttachmentInfo).mockRejectedValue(new Error('down'));
    render(<div>{renderTextWithMentions('https://qu.ax/DocNew')}</div>);
    fireEvent.error(screen.getByAltText('Attached image'));
    expect(await screen.findByText('https://qu.ax/DocNew')).toBeInTheDocument();
    expect(screen.queryByAltText('Attached image')).toBeNull();
  });
});

describe('link previews', () => {
  it('pick the first link that is not shown some other way', () => {
    expect(
      findPreviewLink('https://qu.ax/Ab1 https://osm.org/?mlat=1&mlon=2 (https://a.com/x?y=1).')
    ).toBe('https://a.com/x?y=1');
    expect(findPreviewLink('no link')).toBeNull();
  });

  it('show the title, once asked for, and nothing on failure', async () => {
    vi.mocked(api.getLinkPreview).mockResolvedValueOnce({
      url: 'https://a.com/',
      site: 'a.com',
      title: 'A page',
      description: null,
    });
    const { unmount } = render(<LinkPreviewCard url="https://a.com/" />);
    expect(await screen.findByText('A page')).toBeInTheDocument();
    unmount();
    render(<LinkPreviewCard url="https://a.com/" />);
    // There at once: filling in later would move the messages below it.
    expect(screen.getByText('A page')).toBeInTheDocument();
    expect(api.getLinkPreview).toHaveBeenCalledTimes(1);

    vi.mocked(api.getLinkPreview).mockRejectedValueOnce(new Error('404'));
    const { container } = render(<LinkPreviewCard url="https://b.com/" />);
    await waitFor(() => expect(api.getLinkPreview).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });

  it('are there at once after the app starts again, also offline', async () => {
    vi.mocked(api.getLinkPreview).mockResolvedValueOnce({
      url: 'https://c.com/',
      site: 'c.com',
      title: 'Kept page',
      description: null,
    });
    const { unmount } = render(<LinkPreviewCard url="https://c.com/" />);
    await screen.findByText('Kept page');
    await waitFor(() =>
      expect(localStorage.getItem('meshshack-link-preview-answers')).toContain('Kept page')
    );
    unmount();

    vi.resetModules();
    const { api: freshApi } = await import('../api');
    vi.mocked(freshApi.getLinkPreview).mockReset().mockRejectedValue(new Error('offline'));
    const fresh = await import('../components/LinkPreviewCard');
    render(<fresh.LinkPreviewCard url="https://c.com/" />);
    expect(screen.getByText('Kept page')).toBeInTheDocument();
    await waitFor(() => expect(freshApi.getLinkPreview).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Kept page')).toBeInTheDocument();
  });
});
