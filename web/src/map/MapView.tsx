/**
 * The map. MapLibre is loaded after the interface, so numbers never wait for it.
 * `data-idle` on the wrapper turns "true" once tiles and layers have settled.
 */
import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibre, Marker, GeoJSONSource } from 'maplibre-gl';
import type { LonLat } from '../core/geo';
import type { MapProps } from '../app/mapProps';
import { letter } from '../app/table';
import { BAND_COLORS } from './style';

type Library = Awaited<ReturnType<typeof import('./maplibre').loadMapLibre>>;

const SF: LonLat = [-122.4376, 37.7605];
const BAND_LABELS = ['0–5', '5–10', '10–15'];
/** Roughly what the tiles cover. A point outside it would frame blank paper. */
const inView = ([lon, lat]: LonLat) => lon > -122.54 && lon < -122.34 && lat > 37.69 && lat < 37.85;

const lines = (features: { coordinates: LonLat[][]; band?: number }[]) => ({
  type: 'FeatureCollection' as const,
  features: features.map(({ coordinates, band }) => ({
    type: 'Feature' as const,
    properties: { band: band ?? 0 },
    geometry: { type: 'MultiLineString' as const, coordinates },
  })),
});

export function MapView({ origins, focus, recenter, walkshed, path, destination, framed, pending, onPick, onFocus }: MapProps) {
  const element = useRef<HTMLDivElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: MapLibre; library: Library } | null>(null);
  const [broken, setBroken] = useState(false);
  /** Set once the first tiles are on screen. */
  const [drawn, setDrawn] = useState(false);
  const pick = useRef(onPick);
  pick.current = onPick;
  const choose = useRef(onFocus);
  choose.current = onFocus;

  useEffect(() => {
    let map: MapLibre | undefined;
    let gone = false;
    const settle = (idle: boolean) => wrapper.current?.setAttribute('data-idle', String(idle));
    import('./maplibre')
      .then((module) => module.loadMapLibre())
      .then(
      (library) => {
        if (gone || !element.current) return;
        try {
          map = library.createMap(element.current, SF);
        } catch {
          setBroken(true);
          return;
        }
        const created = map;
        created.on('dataloading', () => settle(false));
        created.on('movestart', () => settle(false));
        created.on('idle', () => settle(true));
        created.once('idle', () => setDrawn(true));
        created.on('click', (event) => pick.current([event.lngLat.lng, event.lngLat.lat]));
        created.once('style.load', () => setReady({ map: created, library }));
      },
      () => setBroken(true),
    );
    return () => {
      gone = true;
      map?.remove();
    };
  }, []);

  // Origin markers, and a view that shows them all.
  const placed = origins.map((o) => `${o.lon},${o.lat}`).join(';');
  const originList = useRef(origins);
  originList.current = origins;
  useEffect(() => {
    if (!ready) return;
    const { map, library } = ready;
    const markers: Marker[] = originList.current.map((origin, column) => {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `pin origin-${column}`;
      pin.textContent = letter(column);
      pin.setAttribute('aria-label', `Show the walk from ${letter(column)}`);
      pin.addEventListener('click', (event) => {
        // Otherwise the map also takes it as a tap on that spot.
        event.stopPropagation();
        choose.current(column);
      });
      return library.createMarker(pin, [origin.lon, origin.lat], map);
    });
    // A link from elsewhere is refused once routed; do not fly there meanwhile.
    const points = originList.current.map((o): LonLat => [o.lon, o.lat]).filter(inView);
    if (points.length === 1) map.easeTo({ center: points[0], zoom: 14.2, duration: 0 });
    else if (points.length > 1) library.fit(map, points, 13.5);
    return () => markers.forEach((marker) => marker.remove());
  }, [ready, placed]);

  // One address in view at street level when the reader picks it.
  const focused = useRef(focus);
  focused.current = focus;
  useEffect(() => {
    const origin = originList.current[focused.current];
    if (!ready || !origin || recenter === 0) return;
    ready.map.easeTo({ center: [origin.lon, origin.lat], zoom: 14.2, duration: 400 });
  }, [ready, recenter]);

  useEffect(() => {
    if (!ready) return;
    wrapper.current?.setAttribute('data-idle', 'false');
    ready.map
      .getSource<GeoJSONSource>('walkshed')
      ?.setData(lines((walkshed ?? []).map((coordinates, band) => ({ coordinates, band }))));
    ready.map.triggerRepaint();
  }, [ready, walkshed]);

  useEffect(() => {
    if (!ready) return;
    const { map, library } = ready;
    wrapper.current?.setAttribute('data-idle', 'false');
    map.getSource<GeoJSONSource>('path')?.setData(lines(path ? [{ coordinates: [path] }] : []));
    map.triggerRepaint();
    if (!path || !destination) return;
    const dot = document.createElement('div');
    dot.className = 'destination';
    const marker = library.createMarker(dot, destination, map);
    return () => {
      marker.remove();
    };
  }, [ready, path, destination?.[0], destination?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyed on the selected walk alone, so hovering never moves the camera.
  useEffect(() => {
    if (!ready || !framed?.length) return;
    wrapper.current?.setAttribute('data-idle', 'false');
    ready.library.frame(ready.map, framed);
  }, [ready, framed]);

  useEffect(() => {
    if (!ready || !pending) return;
    const dot = document.createElement('div');
    dot.className = 'pending';
    const marker = ready.library.createMarker(dot, pending, ready.map);
    return () => {
      marker.remove();
    };
  }, [ready, pending]);

  return (
    <div className="map" ref={wrapper} data-idle="false" data-path={path ? 'true' : undefined}>
      <div ref={element} className="map-canvas" role="region" aria-label="Map. Tap a spot to add it as an address." />
      {broken && <p className="map-broken">The map could not start. The walking times still work.</p>}
      {!drawn && !broken && <p className="map-wait">Map still loading…</p>}
      {walkshed && (
        <div className="legend">
          <span>
            Walk from <b className={`origin-${focus}`}>{letter(focus)}</b>, min
          </span>
          {BAND_COLORS.map((color, band) => (
            <span key={color} className="key">
              <i style={{ background: color }} />
              {BAND_LABELS[band]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
