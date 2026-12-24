import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TracePane } from '../components/TracePane';
import type { Contact, RadioConfig, RadioTraceResponse } from '../types';
import { CONTACT_TYPE_REPEATER } from '../types';

function makeContact(
  publicKey: string,
  name: string | null,
  type = CONTACT_TYPE_REPEATER,
  overrides: Partial<Contact> = {}
): Contact {
  return {
    public_key: publicKey,
    name,
    type,
    flags: 0,
    direct_path: null,
    direct_path_len: -1,
    direct_path_hash_mode: -1,
    last_advert: null,
    lat: null,
    lon: null,
    last_seen: null,
    on_radio: false,
    favorite: false,
    last_contacted: null,
    last_read_at: null,
    first_seen: null,
    ...overrides,
  };
}

const config: RadioConfig = {
  public_key: 'ff'.repeat(32),
  name: 'Base Radio',
  lat: 10,
  lon: 20,
  tx_power: 17,
  max_tx_power: 22,
  radio: { freq: 910.525, bw: 62.5, sf: 7, cr: 5 },
  path_hash_mode: 0,
  path_hash_mode_supported: true,
};

const browseAll = () => fireEvent.click(screen.getByRole('button', { name: /^browse all/i }));

const hopCount = () =>
  within(screen.getByRole('region', { name: 'Path' })).queryAllByRole('button', {
    name: /^remove /i,
  }).length;

describe('TracePane', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows only full-key repeaters and filters by name or key', () => {
    render(
      <TracePane
        config={config}
        onRunTracePath={vi.fn()}
        contacts={[
          makeContact('11'.repeat(32), 'Relay Alpha'),
          makeContact('22'.repeat(6), 'Prefix Relay'),
          makeContact('33'.repeat(32), 'Client Node', 1),
          makeContact('44'.repeat(32), 'Relay Beta'),
        ]}
      />
    );

    expect(screen.getByText('Relay Alpha')).toBeInTheDocument();
    expect(screen.getByText('Relay Beta')).toBeInTheDocument();
    expect(screen.queryByText('Prefix Relay')).not.toBeInTheDocument();
    expect(screen.queryByText('Client Node')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search repeaters'), { target: { value: 'beta' } });
    expect(screen.queryByText('Relay Alpha')).not.toBeInTheDocument();
    expect(screen.getByText('Relay Beta')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search repeaters'), { target: { value: '111111' } });
    expect(screen.getByText('Relay Alpha')).toBeInTheDocument();
  });

  it('sorts by when a repeater was heard here, not by its own clock', () => {
    render(
      <TracePane
        config={config}
        onRunTracePath={vi.fn()}
        contacts={[
          makeContact('11'.repeat(32), 'Relay Fast', undefined, {
            last_seen: 1000,
            last_advert: 9_000_000_000,
          }),
          makeContact('22'.repeat(32), 'Relay Fresh', undefined, { last_seen: 2000 }),
        ]}
      />
    );
    browseAll();
    fireEvent.click(screen.getByRole('button', { name: 'Heard' }));
    const names = screen.getAllByText(/^Relay F/).map((element) => element.textContent);
    expect(names).toEqual(['Relay Fresh', 'Relay Fast']);
  });

  it('adds, reorders, removes, and sends a trace path with known repeaters', async () => {
    const relayA = makeContact('11'.repeat(32), 'Relay Alpha');
    const relayB = makeContact('22'.repeat(32), 'Relay Beta');
    const onRunTracePath = vi.fn(async (): Promise<RadioTraceResponse> => ({
      path_len: 2,
      timeout_seconds: 6,
      nodes: [
        {
          role: 'repeater',
          public_key: relayB.public_key,
          name: relayB.name,
          observed_hash: relayB.public_key.slice(0, 8),
          snr: 7.5,
        },
        {
          role: 'repeater',
          public_key: relayA.public_key,
          name: relayA.name,
          observed_hash: relayA.public_key.slice(0, 8),
          snr: 3.25,
        },
        {
          role: 'local',
          public_key: config.public_key,
          name: config.name,
          observed_hash: null,
          snr: 5.0,
        },
      ],
    }));

    render(
      <TracePane config={config} onRunTracePath={onRunTracePath} contacts={[relayA, relayB]} />
    );

    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));
    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay beta/i }));

    expect(hopCount()).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: /move relay beta up/i }));
    fireEvent.click(screen.getByRole('button', { name: /send trace/i }));

    await waitFor(() => {
      expect(onRunTracePath).toHaveBeenCalledWith(4, [
        { public_key: relayB.public_key },
        { public_key: relayA.public_key },
      ]);
    });

    expect(screen.getByRole('status')).toHaveTextContent('The trace came back');
    expect(screen.getByText('+7.5 dB')).toBeInTheDocument();
    expect(screen.getByText('+5.0 dB')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /remove relay alpha/i }));
    expect(hopCount()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: /remove relay beta/i }));
    expect(hopCount()).toBe(0);
  });

  it('reverse link appends the reversed hop chain to build a return path (issue #287)', async () => {
    const relayA = makeContact('11'.repeat(32), 'Relay Alpha');
    const relayB = makeContact('22'.repeat(32), 'Relay Beta');
    const relayC = makeContact('33'.repeat(32), 'Relay Charlie');
    const onRunTracePath = vi.fn(async (): Promise<RadioTraceResponse> => ({
      path_len: 0,
      timeout_seconds: 6,
      nodes: [],
    }));

    render(
      <TracePane
        config={config}
        onRunTracePath={onRunTracePath}
        contacts={[relayA, relayB, relayC]}
      />
    );

    // Single hop: there is nothing to reverse.
    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));
    expect(screen.queryByRole('button', { name: /return the same way/i })).not.toBeInTheDocument();

    // R1, R2, R3 -> append R2, R1 => R1, R2, R3, R2, R1.
    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay beta/i }));
    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay charlie/i }));
    fireEvent.click(screen.getByRole('button', { name: /return the same way/i }));

    expect(hopCount()).toBe(5);

    fireEvent.click(screen.getByRole('button', { name: /send trace/i }));
    await waitFor(() => {
      expect(onRunTracePath).toHaveBeenCalledWith(4, [
        { public_key: relayA.public_key },
        { public_key: relayB.public_key },
        { public_key: relayC.public_key },
        { public_key: relayB.public_key },
        { public_key: relayA.public_key },
      ]);
    });
  });

  it('allows adding the same repeater multiple times from the picker row', () => {
    const relayA = makeContact('11'.repeat(32), 'Relay Alpha');

    render(<TracePane config={config} onRunTracePath={vi.fn()} contacts={[relayA]} />);

    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));
    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));

    expect(hopCount()).toBe(2);
    expect(screen.getByText(/added 2 times/)).toBeInTheDocument();
  });

  it('adds custom hops from the modal and locks later custom hops to the same byte width', async () => {
    const relayA = makeContact('11'.repeat(32), 'Relay Alpha');
    const onRunTracePath = vi.fn(async (): Promise<RadioTraceResponse> => ({
      path_len: 2,
      timeout_seconds: 4.5,
      nodes: [
        {
          role: 'custom',
          public_key: null,
          name: null,
          observed_hash: 'ae',
          snr: 4.0,
        },
        {
          role: 'repeater',
          public_key: relayA.public_key,
          name: relayA.name,
          observed_hash: '11',
          snr: 2.0,
        },
        {
          role: 'local',
          public_key: config.public_key,
          name: config.name,
          observed_hash: null,
          snr: 3.0,
        },
      ],
    }));

    render(<TracePane config={config} onRunTracePath={onRunTracePath} contacts={[relayA]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add by key prefix' }));
    fireEvent.click(screen.getByRole('button', { name: '1-byte' }));
    fireEvent.change(screen.getByLabelText('Repeater prefix'), { target: { value: 'ae' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add custom hop' }));

    expect(hopCount()).toBe(1);
    expect(screen.getByText('AE (1-byte)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));
    fireEvent.click(screen.getByRole('button', { name: /send trace/i }));

    await waitFor(() => {
      expect(onRunTracePath).toHaveBeenCalledWith(1, [
        { hop_hex: 'ae' },
        { public_key: relayA.public_key },
      ]);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add by key prefix' }));
    expect(screen.getByRole('button', { name: '2-byte' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '4-byte' })).toBeDisabled();
    expect(screen.getByText(/custom hops are locked to 1-byte prefixes/i)).toBeInTheDocument();
  });

  it('lists recent traces as readable rows with hop count and age', () => {
    const relayB = makeContact('22'.repeat(32), 'Relay Beta');
    localStorage.setItem(
      'meshshack-recent-traces',
      JSON.stringify([
        {
          ranAt: Date.now() - 5 * 60 * 1000,
          hops: [
            { kind: 'repeater', publicKey: relayB.public_key, displayName: 'Relay Beta' },
            { kind: 'custom', hopHex: 'ae', hopBytes: 1, displayName: 'AE (1B)' },
          ],
        },
      ])
    );

    render(<TracePane config={config} onRunTracePath={vi.fn()} contacts={[relayB]} />);

    const row = screen.getByRole('button', { name: /^load trace:/i });
    expect(row).toHaveTextContent('Relay Beta');
    expect(row).toHaveTextContent('AE (1B)');
    expect(row).toHaveTextContent('2 hops · 5m');
    // The full key stays available on hover, out of the visible label.
    expect(row).not.toHaveTextContent('222222222222');
    expect(row.getAttribute('title')).toContain('Relay Beta (222222222222)');
  });

  it('lists the closest first, and those without a known distance last', () => {
    const at = (key: string, name: string, lat: number | null, last_seen: number) =>
      makeContact(key.repeat(64), name, CONTACT_TYPE_REPEATER, { lat, lon: lat && 20, last_seen });
    const contacts = [
      at('1', 'Relay A far', 12, 100),
      at('2', 'Relay B unknown', null, 300),
      at('3', 'Relay C near', 10.1, 200),
    ];
    const names = () => screen.getAllByText(/^Relay [ABC]/).map((element) => element.textContent);
    const { rerender } = render(
      <TracePane config={config} onRunTracePath={vi.fn()} contacts={contacts} />
    );
    expect(names()).toEqual(['Relay C near', 'Relay A far', 'Relay B unknown']);

    // A radio without a location has no distances: the last heard come first.
    rerender(
      <TracePane
        config={{ ...config, lat: 0, lon: 0 }}
        onRunTracePath={vi.fn()}
        contacts={contacts}
      />
    );
    expect(names()).toEqual(['Relay B unknown', 'Relay C near', 'Relay A far']);
    browseAll();
    expect(screen.getByRole('button', { name: 'Dist.' })).toBeDisabled();
  });

  it('caps the rendered repeater list and reports the overflow', () => {
    const contacts = Array.from({ length: 70 }, (_, i) =>
      makeContact(i.toString(16).padStart(2, '0').repeat(32), `Relay ${String(i).padStart(3, '0')}`)
    );

    render(<TracePane config={config} onRunTracePath={vi.fn()} contacts={contacts} />);

    // The page opens with a few, not with everything ever heard.
    expect(screen.getAllByRole('button', { name: /^add repeater/i })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Browse all 70' }));
    expect(screen.getAllByRole('button', { name: /^add repeater/i })).toHaveLength(60);
    expect(screen.getByText(/showing the first 60 of 70 repeaters/i)).toBeInTheDocument();
  });

  it('drops an in-flight result after the draft path changes', async () => {
    const relayA = makeContact('11'.repeat(32), 'Relay Alpha');
    const relayB = makeContact('22'.repeat(32), 'Relay Beta');
    let resolveTrace: ((value: RadioTraceResponse) => void) | null = null;
    const onRunTracePath = vi.fn(
      () =>
        new Promise<RadioTraceResponse>((resolve) => {
          resolveTrace = resolve;
        })
    );

    render(
      <TracePane config={config} onRunTracePath={onRunTracePath} contacts={[relayA, relayB]} />
    );

    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay alpha/i }));
    fireEvent.click(screen.getByRole('button', { name: /send trace/i }));

    await waitFor(() => {
      expect(onRunTracePath).toHaveBeenCalledWith(4, [{ public_key: relayA.public_key }]);
    });

    fireEvent.click(screen.getByRole('button', { name: /^add repeater relay beta/i }));

    expect(hopCount()).toBe(2);
    expect(screen.getByRole('button', { name: /send trace/i })).toBeEnabled();

    await act(async () => {
      resolveTrace?.({
        path_len: 1,
        timeout_seconds: 6,
        nodes: [
          {
            role: 'repeater',
            public_key: relayA.public_key,
            name: relayA.name,
            observed_hash: relayA.public_key.slice(0, 8),
            snr: 7.5,
          },
          {
            role: 'local',
            public_key: config.public_key,
            name: config.name,
            observed_hash: null,
            snr: 5.0,
          },
        ],
      });
    });

    expect(screen.queryByText('+7.5 dB')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  describe('favorites and going through a repeater', () => {
    const mine = makeContact('11'.repeat(32), 'Home Relay');
    const far = makeContact('22'.repeat(32), 'Far Relay');
    const other = makeContact('33'.repeat(32), 'Other Relay');
    const contacts = [far, mine, other];
    const sent = (...relays: Contact[]) => relays.map((r) => ({ public_key: r.public_key }));
    const rows = () =>
      screen
        .getAllByRole('button', { name: /^add repeater/i })
        .map((row) => row.getAttribute('aria-label'));
    const add = (name: string) => {
      fireEvent.change(screen.getByLabelText('Search repeaters'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: `Add repeater ${name}` }));
    };
    const goThrough = (contact: Contact | null) =>
      fireEvent.change(screen.getByLabelText('Always go through'), {
        target: { value: contact?.public_key ?? '' },
      });
    const traceResult: RadioTraceResponse = { path_len: 1, timeout_seconds: 6, nodes: [] };
    const send = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /send trace|trace again/i }));
      });
    };
    const pane = (onRunTracePath = vi.fn(async () => traceResult)) => {
      const view = render(
        <TracePane config={config} onRunTracePath={onRunTracePath} contacts={contacts} />
      );
      return { ...view, onRunTracePath };
    };

    it('opens with starred repeaters, and does not add them to the path', () => {
      const { unmount } = pane();
      fireEvent.click(screen.getByRole('button', { name: 'Add Other Relay to trace favorites' }));
      expect(rows()).toEqual(['Add repeater Other Relay']);
      expect(hopCount()).toBe(0);
      unmount();

      pane();
      expect(rows()).toEqual(['Add repeater Other Relay']);
      fireEvent.change(screen.getByLabelText('Search repeaters'), { target: { value: 'far' } });
      expect(rows()).toEqual(['Add repeater Far Relay']);
      fireEvent.change(screen.getByLabelText('Search repeaters'), { target: { value: '' } });
      fireEvent.click(
        screen.getByRole('button', { name: 'Remove Other Relay from trace favorites' })
      );
      expect(screen.queryByText('Favorites')).not.toBeInTheDocument();
    });

    it('shows each signal on the path itself, also for the repeater it goes through', async () => {
      localStorage.setItem('meshshack-trace-via', JSON.stringify(mine.public_key));
      const snr = [9, 4.5, 3, 8];
      const nodes = [mine, far, mine, null].map((contact, i) => ({
        role: contact ? ('repeater' as const) : ('local' as const),
        public_key: contact?.public_key ?? config.public_key,
        name: contact?.name ?? config.name,
        observed_hash: null,
        snr: snr[i],
      }));
      pane(vi.fn(async () => ({ path_len: 3, timeout_seconds: 6, nodes })));
      add('Far Relay');
      await send();
      expect(screen.getAllByText(/ dB$/).map((element) => element.textContent)).toEqual([
        '+9.0 dB',
        '+4.5 dB',
        '+3.0 dB',
        '+8.0 dB',
      ]);
    });

    it('shows a phone the list or the path, one at a time', () => {
      pane();
      const list = () => screen.getByRole('region', { name: 'Repeaters' });
      const path = () => screen.getByRole('region', { name: 'Path' });
      expect(list()).not.toHaveClass('hidden');
      add('Far Relay');
      expect(list()).toHaveClass('hidden');
      expect(path()).not.toHaveClass('hidden');
      expect(screen.getByLabelText('Search repeaters')).toHaveValue('');

      fireEvent.click(screen.getByRole('button', { name: 'Add hop' }));
      expect(list()).not.toHaveClass('hidden');
      expect(path()).toHaveClass('hidden');
      add('Other Relay');
      expect(path()).not.toHaveClass('hidden');
      expect(hopCount()).toBe(2);

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(list()).not.toHaveClass('hidden');
    });

    it('sends out and back through the chosen repeater, and remembers it', async () => {
      localStorage.setItem('meshshack-trace-favorites', JSON.stringify([mine.public_key]));
      const { unmount } = pane();
      goThrough(mine);
      unmount();

      const { onRunTracePath } = pane();
      add('Far Relay');
      expect(screen.getAllByText('through')).toHaveLength(2);
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(mine, far, mine));

      goThrough(null);
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(far));
    });

    it('does not repeat the repeater at an end that already has it', async () => {
      localStorage.setItem('meshshack-trace-favorites', JSON.stringify([mine.public_key]));
      localStorage.setItem('meshshack-trace-via', JSON.stringify(mine.public_key));
      const { onRunTracePath } = pane();
      add('Home Relay');
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(mine));
      add('Far Relay');
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(mine, far, mine));
    });

    it('runs a recent trace again exactly as it was', async () => {
      const saved = (...relays: Contact[]) => ({
        ranAt: Date.now(),
        hops: relays.map((r) => ({
          kind: 'repeater',
          publicKey: r.public_key,
          displayName: r.name,
        })),
      });
      localStorage.setItem('meshshack-trace-favorites', JSON.stringify([mine.public_key]));
      localStorage.setItem('meshshack-trace-via', JSON.stringify(mine.public_key));
      localStorage.setItem(
        'meshshack-recent-traces',
        JSON.stringify([saved(other), saved(mine, far, mine)])
      );
      const { onRunTracePath } = pane();
      const load = async (name: RegExp) => {
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name }));
        });
      };

      await load(/^load trace: other relay/i);
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(other));
      expect(screen.queryByText('through')).not.toBeInTheDocument();
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(other));

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      await load(/^load trace: home relay/i);
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(mine, far, mine));
      expect(screen.getAllByText('through')).toHaveLength(2);
      await send();
      expect(onRunTracePath).toHaveBeenLastCalledWith(4, sent(mine, far, mine));
    });
  });
});
