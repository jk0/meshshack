import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  conversationExportUrl,
  ExportConversationButton,
} from '../components/ExportConversationButton';

describe('conversation export', () => {
  it('builds download links with the browser time zone', () => {
    const url = new URL(conversationExportUrl('contact', 'abc', 'csv'), 'http://x/');
    expect(url.pathname).toBe('/api/messages/export');
    expect(url.searchParams.get('type')).toBe('PRIV');
    expect(url.searchParams.get('conversation_key')).toBe('abc');
    expect(url.searchParams.get('format')).toBe('csv');
    expect(url.searchParams.get('tz')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('offers Markdown and CSV downloads', async () => {
    render(<ExportConversationButton type="channel" conversationKey="AB" />);
    await userEvent.click(screen.getByRole('button', { name: 'Export conversation' }));

    const markdown = screen.getByRole('menuitem', { name: 'Markdown (.md)' });
    expect(markdown).toHaveAttribute('download');
    expect(markdown.getAttribute('href')).toContain('type=CHAN');
    expect(markdown.getAttribute('href')).toContain('format=markdown');

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
