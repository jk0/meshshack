/**
 * A place is shared as an OpenStreetMap link, which opens in any client.
 * osm.org is short: a mesh message has little room.
 */

/** Five decimals is about a metre. */
const DECIMALS = 5;

export function buildLocationLink(lat: number, lon: number): string {
  return `https://osm.org/?mlat=${lat.toFixed(DECIMALS)}&mlon=${lon.toFixed(DECIMALS)}`;
}

/** The place an OpenStreetMap marker link points at, or null. */
export function parseLocationLink(url: string): { lat: number; lon: number } | null {
  if (!/^https?:\/\/(www\.)?(osm|openstreetmap)\.org\/\?/i.test(url)) return null;
  const params = new URLSearchParams(url.slice(url.indexOf('?') + 1).split('#')[0]);
  const lat = Number.parseFloat(params.get('mlat') ?? '');
  const lon = Number.parseFloat(params.get('mlon') ?? '');
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

/** Whether this browser can say where it is; it only does so over HTTPS. */
export function canShareLocation(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && 'geolocation' in navigator;
}

/** A link to where this device is. The browser asks the user first. */
export function getMyLocationLink(): Promise<string> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(buildLocationLink(coords.latitude, coords.longitude)),
      (err) =>
        reject(
          new Error(
            err.code === 1
              ? 'Location is turned off for this site. Allow it in your browser settings.'
              : 'Your device could not find its location. Try again in a moment.'
          )
        ),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 }
    );
  });
}
