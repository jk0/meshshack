import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PathHopWidthProvider, usePathHopWidth } from '../contexts/PathHopWidthContext';
import { applyLivePreferences, usePreferenceSync } from '../utils/livePreferences';
import { STATUS_DOT_PULSE_CHANGE_EVENT } from '../utils/statusDotPulse';
import { applyRemotePreferences, flushPreferences, storeSet } from '../utils/syncedStorage';

const HOP_WIDTH = 'remoteterm-show-path-hop-width';
const PULSE = 'remoteterm-status-dot-pulse';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  await flushPreferences();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.fontSize = '';
});

describe('settings changed in another browser', () => {
  it('show in a mounted view and are not sent back', async () => {
    const Probe = () => <p>{usePathHopWidth().showPathHopWidth ? 'on' : 'off'}</p>;
    render(
      <PathHopWidthProvider>
        <Probe />
      </PathHopWidthProvider>
    );
    expect(screen.getByText('off')).toBeInTheDocument();

    act(() => applyLivePreferences({ [HOP_WIDTH]: 'true' }));
    expect(screen.getByText('on')).toBeInTheDocument();

    storeSet(HOP_WIDTH, 'true'); // what a view that saves its state does next
    await flushPreferences();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('apply the theme and font size, and fire a setting’s own event', () => {
    const onPulse = vi.fn();
    window.addEventListener(STATUS_DOT_PULSE_CHANGE_EVENT, onPulse);
    applyLivePreferences({
      'remoteterm-theme': 'light',
      'remoteterm-font-scale': '120',
      [PULSE]: 'true',
    });
    window.removeEventListener(STATUS_DOT_PULSE_CHANGE_EVENT, onPulse);

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.fontSize).toBe('120%');
    expect(onPulse).toHaveBeenCalledTimes(1);
  });

  it('only reach views that use them, and only when the value is new', () => {
    const reload = vi.fn();
    const Probe = () => {
      usePreferenceSync(reload, PULSE);
      return null;
    };
    render(<Probe />);

    applyLivePreferences({ [HOP_WIDTH]: 'true' });
    expect(reload).not.toHaveBeenCalled();
    applyLivePreferences({ [PULSE]: 'true' });
    applyLivePreferences({ [PULSE]: 'true' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('do not undo a change this browser is still saving', async () => {
    storeSet(HOP_WIDTH, 'false');
    expect(applyRemotePreferences({ [HOP_WIDTH]: 'true' })).toEqual([]);

    let answer = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({ ok: true, status: 200 })))
    );
    const saving = flushPreferences();
    expect(applyRemotePreferences({ [HOP_WIDTH]: 'true' })).toEqual([]);
    answer();
    await saving;
    expect(applyRemotePreferences({ [HOP_WIDTH]: 'true' })).toEqual([HOP_WIDTH]);
  });
});
