import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWebSocket } from '../useWebSocket';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  url: string;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  close(): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  /** False for a connection that died without the browser noticing. */
  answers = true;

  send(data?: string): void {
    if (data === 'ping' && this.answers) this.onmessage?.({ data: '{"type":"pong"}' });
  }
}

const originalWebSocket = globalThis.WebSocket;

describe('useWebSocket lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
  });

  it('says which conversation is being read, and when it no longer is', () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const send = vi.spyOn(MockWebSocket.prototype, 'send') as unknown as ReturnType<typeof vi.fn>;
    const said = () =>
      send.mock.calls
        .map(([data]) => String(data))
        .filter((data) => data.includes('viewing'))
        .map((data) => JSON.parse(data).conversation);
    const { rerender, unmount } = renderHook(({ viewing }) => useWebSocket({ viewing }), {
      initialProps: { viewing: 'channel-A' as string | null },
    });
    act(() => MockWebSocket.instances[0].onopen?.());
    rerender({ viewing: 'channel-A' });
    rerender({ viewing: 'channel-B' });
    expect(said()).toEqual(['channel-A', 'channel-B']);

    act(() => void vi.advanceTimersByTime(30_000));
    expect(said()).toHaveLength(3); // said again, as the server forgets

    focus.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(0);
    });
    expect(said().pop()).toBeNull();

    focus.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(said().pop()).toBe('channel-B');
    // Left open with nobody touching it.
    act(() => void vi.advanceTimersByTime(150_000));
    expect(said().pop()).toBeNull();
    act(() => void document.dispatchEvent(new Event('keydown')));
    expect(said().pop()).toBe('channel-B');

    unmount();
    focus.mockRestore();
    send.mockRestore();
  });

  it('connects again when nothing comes back, and catches up', () => {
    const onReconnect = vi.fn();
    const { unmount } = renderHook(() => useWebSocket({ onReconnect }));
    act(() => MockWebSocket.instances[0].onopen?.());
    act(() => void vi.advanceTimersByTime(120_000));
    expect(MockWebSocket.instances).toHaveLength(1);

    MockWebSocket.instances[0].answers = false;
    act(() => void vi.advanceTimersByTime(60_000));
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[0].readyState).toBe(MockWebSocket.CLOSED);
    act(() => MockWebSocket.instances[1].onopen?.());
    expect(onReconnect).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(120_000));
    expect(MockWebSocket.instances).toHaveLength(2);
    unmount();
  });

  it('checks the connection when the page is shown again', () => {
    const { unmount } = renderHook(() => useWebSocket({}));
    act(() => MockWebSocket.instances[0].onopen?.());
    const show = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));

    show();
    act(() => void vi.advanceTimersByTime(7000));
    expect(MockWebSocket.instances).toHaveLength(1);

    MockWebSocket.instances[0].answers = false;
    show();
    act(() => void vi.advanceTimersByTime(5000));
    expect(MockWebSocket.instances).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(2000));
    expect(MockWebSocket.instances).toHaveLength(2);
    unmount();
  });

  it('does not reconnect after hook unmount cleanup', () => {
    const { unmount } = renderHook(() => useWebSocket({}));

    expect(MockWebSocket.instances).toHaveLength(1);

    act(() => {
      unmount();
    });

    act(() => {
      vi.advanceTimersByTime(3100);
    });

    // Unmount-triggered socket close should not start a new connection.
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('ignores a late close from a socket replaced by a remount', () => {
    // Browsers deliver onclose on a later turn, after StrictMode has remounted.
    const close = vi.spyOn(MockWebSocket.prototype, 'close').mockImplementation(function (
      this: MockWebSocket
    ) {
      this.readyState = MockWebSocket.CLOSED;
      setTimeout(() => this.onclose?.(), 0);
    });
    const send = vi.spyOn(MockWebSocket.prototype, 'send');

    const { unmount } = renderHook(() => useWebSocket({}), { wrapper: StrictMode });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    // One replaced socket, one live one that is still tracked: pinged, then closed.
    expect(MockWebSocket.instances).toHaveLength(2);
    const live = MockWebSocket.instances[1];
    expect(send.mock.contexts).toEqual([live]);
    unmount();
    expect(live.readyState).toBe(MockWebSocket.CLOSED);

    close.mockRestore();
    send.mockRestore();
  });
});
