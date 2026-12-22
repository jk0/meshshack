import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OfflineBanner } from '../components/OfflineBanner';
import { noteResponse } from '../stores/offlineStore';
import type { Channel, Contact } from '../types';
import { pickConversations } from '../utils/offlineCopies';

const SCOPE = 'https://rt.example/app/';

/** Run the service worker with a fake Cache Storage; returns a function that fetches through it. */
function startWorker(fetchMock: ReturnType<typeof vi.fn>) {
  const stores = new Map<string, Map<string, Response>>();
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (key: string) => store.get(key)?.clone(),
        put: async (key: string, response: Response) => void store.set(key, response),
        delete: async (key: string) => store.delete(key),
        keys: async () => [...store.keys()],
      };
    },
  };
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      (handlers[type] = handler),
    registration: { scope: SCOPE },
  };
  const source = readFileSync('public/sw.js', 'utf8');
  new Function('self', 'caches', 'fetch', source)(self, caches, fetchMock);

  const request = async (path: string, init: { mode?: string; method?: string } = {}) => {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    handlers.fetch({
      request: { url: SCOPE + path, method: 'GET', mode: 'cors', ...init },
      respondWith: (response: Promise<Response>) => (answer = response),
      waitUntil: (work: Promise<unknown>) => waits.push(work),
    });
    const response = answer && (await answer);
    await Promise.all(waits);
    return response;
  };
  return { request, stores };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const MESSAGES = 'api/messages?limit=200&type=CHAN&conversation_key=AB';

describe('service worker', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
  });
  afterEach(() => vi.useRealTimers());

  it('answers from the network, and from its copy when that fails', async () => {
    const { request } = startWorker(fetchMock);
    fetchMock.mockResolvedValueOnce(json(['new']));
    const live = await request(MESSAGES);
    expect(live!.headers.get('X-RemoteTerm-Offline')).toBeNull();
    expect(await live!.json()).toEqual(['new']);

    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    const copy = await request(MESSAGES);
    expect(copy!.headers.get('X-RemoteTerm-Offline')).toBe('1');
    expect(await copy!.json()).toEqual(['new']);

    // A tunnel's error page means the same; the API's own errors are passed on.
    fetchMock.mockResolvedValueOnce(
      new Response('<html>', { status: 530, headers: { 'content-type': 'text/html' } })
    );
    expect((await request(MESSAGES))!.status).toBe(200);
    fetchMock.mockResolvedValueOnce(json({ detail: 'radio' }, 503));
    expect((await request(MESSAGES))!.status).toBe(503);
  });

  it('gives its copy when the network hangs', async () => {
    vi.useFakeTimers();
    const { request } = startWorker(fetchMock);
    fetchMock.mockResolvedValueOnce(json([1]));
    await request('api/channels');
    let finish: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = request('api/channels');
    await vi.advanceTimersByTimeAsync(12_000);
    finish(json([2]));
    expect(await (await pending)!.json()).toEqual([1]);
  });

  it('leaves everything else alone', async () => {
    const { request } = startWorker(fetchMock);
    for (const path of [
      'api/radio/private-key',
      'api/messages?q=secret&limit=50',
      `${MESSAGES}&before=5`,
      'docs',
    ]) {
      expect(await request(path)).toBeUndefined();
    }
    expect(await request('api/channels', { method: 'POST' })).toBeUndefined();
    expect(await request('docs', { mode: 'navigate' })).toBeUndefined();
  });

  it('never keeps a sign-in page as the app', async () => {
    const { request, stores } = startWorker(fetchMock);
    const page = new Response('<html>', { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(page, 'redirected', { value: true });
    fetchMock.mockResolvedValueOnce(page);
    await request('', { mode: 'navigate' });
    expect([...stores.values()].every((store) => store.size === 0)).toBe(true);
  });

  it('keeps the page and build files', async () => {
    const { request } = startWorker(fetchMock);
    const html = () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
    fetchMock.mockResolvedValueOnce(html());
    await request('', { mode: 'navigate' });
    fetchMock.mockResolvedValueOnce(new Response('js'));
    await request('assets/a-1.js');
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await (await request('', { mode: 'navigate' }))!.text()).toBe('<html>');
    expect(await (await request('assets/a-1.js'))!.text()).toBe('js');
  });

  it('loads a chat picture once', async () => {
    const { request } = startWorker(fetchMock);
    const picture = (size: number) =>
      new Response('jpg', {
        headers: { 'content-type': 'image/jpeg', 'content-length': String(size) },
      });
    for (const path of ['api/attachments/qu.ax/Ab1', 'api/attachments/hosted?url=x']) {
      fetchMock.mockClear();
      fetchMock.mockResolvedValueOnce(picture(1_000_000));
      await request(path);
      expect(await (await request(path))!.text()).toBe('jpg');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }

    // Not kept: a failure, a file that would take much room, and file details.
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json({ detail: 'Not a picture' }, 404));
    fetchMock.mockResolvedValueOnce(picture(20_000_000));
    fetchMock.mockResolvedValueOnce(picture(20_000_000));
    for (let i = 0; i < 3; i++) await request('api/attachments/qu.ax/Big');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await request('api/attachments/qu.ax/Big/info')).toBeUndefined();
  });
});

describe('offline copies', () => {
  it('cover favorites and recent conversations, not muted or silent ones', () => {
    const channels = [
      { key: 'A', favorite: false, muted: false },
      { key: 'B', favorite: true, muted: false },
      { key: 'C', favorite: false, muted: true },
      { key: 'D', favorite: false, muted: false },
    ] as Channel[];
    const contacts = [{ public_key: 'ee', favorite: false }] as Contact[];
    const times = { 'channel-A': 5, 'channel-B': 1, 'channel-C': 9, 'contact-ee': 7 };
    expect(pickConversations(channels, contacts, times).map((c) => c.key)).toEqual([
      'B',
      'ee',
      'A',
    ]);
  });

  it('are announced until the server answers again', () => {
    render(<OfflineBanner />);
    const from = (offline: boolean) =>
      act(() =>
        noteResponse({ headers: new Headers(offline ? { 'X-RemoteTerm-Offline': '1' } : {}) })
      );
    from(true);
    expect(screen.getByRole('status')).toHaveTextContent("Can't reach RemoteTerm");
    from(false);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => void window.dispatchEvent(new Event('remoteterm-offline')));
    expect(screen.getByRole('status')).toBeInTheDocument();
    from(false);
  });
});
