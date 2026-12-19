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

  static asyncClose = false;

  close(): void {
    this.readyState = MockWebSocket.CLOSED;
    if (MockWebSocket.asyncClose) {
      // Real browsers deliver onclose on a later turn, not inside close().
      setTimeout(() => this.onclose?.(), 0);
    } else {
      this.onclose?.();
    }
  }

  send(): void {}
}

const originalWebSocket = globalThis.WebSocket;

describe('useWebSocket lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    MockWebSocket.asyncClose = false;
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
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

  describe('when onclose arrives on a later turn', () => {
    const openSockets = () =>
      MockWebSocket.instances.filter((ws) => ws.readyState !== MockWebSocket.CLOSED);

    beforeEach(() => {
      MockWebSocket.asyncClose = true;
    });

    it('keeps exactly one open socket after a StrictMode remount', () => {
      renderHook(() => useWebSocket({}), { reactStrictMode: true });

      act(() => {
        vi.advanceTimersByTime(10_000);
      });

      expect(openSockets()).toHaveLength(1);
    });

    it('ignores a stale socket close instead of opening another socket', () => {
      const onMessage = vi.fn();
      const { unmount } = renderHook(() => useWebSocket({ onMessage }), {
        reactStrictMode: true,
      });

      act(() => {
        vi.advanceTimersByTime(10_000);
      });

      const live = openSockets();
      expect(live).toHaveLength(1);

      act(() => {
        unmount();
        vi.advanceTimersByTime(10_000);
      });

      expect(openSockets()).toHaveLength(0);
    });

    it('still reconnects when the live socket drops', () => {
      renderHook(() => useWebSocket({}));
      const first = MockWebSocket.instances[0];

      act(() => {
        first.close();
        vi.advanceTimersByTime(3100);
      });

      expect(MockWebSocket.instances).toHaveLength(2);
      expect(openSockets()).toHaveLength(1);
    });
  });
});
