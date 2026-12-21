import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ComposerMenu } from '../components/ComposerMenu';
import { buildLocationLink, parseLocationLink } from '../utils/location';

describe('shared locations', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('round-trip through a link', () => {
    const link = buildLocationLink(35.1234567, -80.9876543);
    expect(link).toBe('https://osm.org/?mlat=35.12346&mlon=-80.98765');
    expect(parseLocationLink(link)).toEqual({ lat: 35.12346, lon: -80.98765 });
    expect(parseLocationLink('https://www.openstreetmap.org/?mlat=1&mlon=2#map=15/1/2')).toEqual({
      lat: 1,
      lon: 2,
    });
    for (const url of [
      'https://osm.org/?mlat=95&mlon=2',
      'https://osm.org/?mlat=1',
      'https://osm.org.evil.com/?mlat=1&mlon=2',
      'https://osm.org/about',
    ]) {
      expect(parseLocationLink(url)).toBeNull();
    }
  });

  it('are put in the message box, not sent', async () => {
    vi.stubGlobal('isSecureContext', true);
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 1, longitude: 2 } } as GeolocationPosition),
      },
    });
    const onInsert = vi.fn();
    render(
      <ComposerMenu maxBytes={140} onAttach={vi.fn()} onInsert={onInsert} onSendPoll={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add my location' }));
    await waitFor(() =>
      expect(onInsert).toHaveBeenCalledWith('https://osm.org/?mlat=1.00000&mlon=2.00000')
    );
    // @ts-expect-error jsdom has none of its own
    delete navigator.geolocation;
  });
});
