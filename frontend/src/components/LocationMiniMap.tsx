import { CircleMarker, MapContainer, Popup, TileLayer } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { DARK_TILES } from '../utils/mapTiles';

/** A small map with one marker. */
export default function LocationMiniMap({
  lat,
  lon,
  label,
  draggable = true,
}: {
  lat: number;
  lon: number;
  label: string;
  /** Off where dragging it would get in the way of scrolling. */
  draggable?: boolean;
}) {
  return (
    <div className="isolate h-48 overflow-hidden rounded border border-border">
      {/* Leaflet ignores center changes after mount. Wheel zoom would trap pane scrolling. */}
      <MapContainer
        key={`${lat},${lon}`}
        center={[lat, lon]}
        zoom={13}
        scrollWheelZoom={false}
        dragging={draggable}
        className="h-full w-full"
        style={{ background: DARK_TILES.background }}
      >
        <TileLayer
          attribution={DARK_TILES.attribution}
          url={DARK_TILES.url}
          className={DARK_TILES.className}
          referrerPolicy="strict-origin-when-cross-origin"
        />
        <CircleMarker
          center={[lat, lon]}
          radius={7}
          pathOptions={{ color: '#1d4ed8', fillColor: '#3b82f6', fillOpacity: 1, weight: 2 }}
        >
          <Popup>
            <span className="text-sm">{label}</span>
          </Popup>
        </CircleMarker>
      </MapContainer>
    </div>
  );
}
