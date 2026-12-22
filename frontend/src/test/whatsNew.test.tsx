import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entriesSince, useWhatsNew, WhatsNewDialog } from '../components/WhatsNewDialog';
import { setHealth } from '../stores/healthStore';
import type { HealthStatus } from '../types';

const entries = [
  { version: '3.30.0+jk0.3', date: '2026-12-20', body: 'Fork release.\n\n* Feature: `new` thing' },
  { version: '3.30.0+jk0.2', date: '2026-12-19', body: '* Feature: menu' },
  { version: '3.30.0+jk0.1', date: '2026-12-19', body: '* First' },
];

vi.mock('../api', () => ({
  api: { getChangelog: vi.fn(() => Promise.resolve({ entries })) },
}));

function Harness() {
  const { state, close } = useWhatsNew();
  return <WhatsNewDialog state={state} onClose={close} />;
}

function running(version: string) {
  act(() => setHealth({ app_info: { version, commit_hash: null } } as unknown as HealthStatus));
}

describe('entriesSince', () => {
  it('lists the entries newer than the last version seen', () => {
    expect(entriesSince(entries, '3.30.0+jk0.1').map((e) => e.version)).toEqual([
      '3.30.0+jk0.3',
      '3.30.0+jk0.2',
    ]);
    expect(entriesSince(entries, '3.30.0+jk0.3')).toEqual([]);
    expect(entriesSince(entries, '2.0.0')).toHaveLength(3);
  });
});

describe("What's new after an update", () => {
  beforeEach(() => {
    localStorage.clear();
    act(() => setHealth(null));
  });

  it('says nothing on a first visit, and remembers the version', async () => {
    running('3.30.0+jk0.3');
    render(<Harness />);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem('remoteterm-last-seen-version')).toBe('3.30.0+jk0.3');
  });

  it('shows what changed since the last version seen, once', async () => {
    localStorage.setItem('remoteterm-last-seen-version', '3.30.0+jk0.1');
    running('3.30.0+jk0.3');
    const { unmount } = render(<Harness />);

    expect(await screen.findByText("What's new in 3.30.0+jk0.3")).toBeInTheDocument();
    expect(screen.getByText('Feature: menu')).toBeInTheDocument();
    expect(screen.getByText('new').tagName).toBe('CODE');
    expect(screen.queryByText('First')).not.toBeInTheDocument();

    await act(async () => screen.getByRole('button', { name: /close/i }).click());
    expect(localStorage.getItem('remoteterm-last-seen-version')).toBe('3.30.0+jk0.3');
    unmount();

    render(<Harness />);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps both ways to close outside the scrolling list', async () => {
    localStorage.setItem('remoteterm-last-seen-version', '3.30.0+jk0.1');
    running('3.30.0+jk0.3');
    render(<Harness />);

    const list = await screen.findByRole('region', { name: 'Changes' });
    expect(list).toContainElement(screen.getByText('Feature: menu'));
    expect(list).not.toContainElement(screen.getByRole('button', { name: 'Close' }));
    const done = screen.getByRole('button', { name: 'Got it' });
    expect(list).not.toContainElement(done);

    await act(async () => done.click());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(localStorage.getItem('remoteterm-last-seen-version')).toBe('3.30.0+jk0.3');
  });
});
