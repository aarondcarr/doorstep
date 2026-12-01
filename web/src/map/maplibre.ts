/**
 * Everything that touches the MapLibre runtime. The library itself is fetched
 * from assets/maplibre/ (see scripts/vite-maplibre.ts), after the interface.
 */
import type { LngLatBounds, Map, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import { appBase } from '../app/base';
import type { LonLat } from '../core/geo';
import { basemapStyle } from './style';

export async function loadMapLibre() {
  // Absolute, so neither the import nor the worker resolves against this chunk.
  const folder = new URL('assets/maplibre/', appBase()).href;
  const library: typeof import('maplibre-gl') = await import(/* @vite-ignore */ `${folder}maplibre-gl.mjs`);
  library.setWorkerUrl(`${folder}maplibre-gl-worker.mjs`);
  library.addProtocol('pmtiles', new Protocol().tile);

  const boundsOf = (points: LonLat[]): LngLatBounds => {
    const bounds = new library.LngLatBounds(points[0], points[0]);
    for (const point of points) bounds.extend(point);
    return bounds;
  };
  // A fifth of a short map, so a pin at the edge of the walk clears the legend.
  const padding = (map: Map) => Math.min(60, map.getContainer().clientHeight / 5);

  return {
    createMap(container: HTMLElement, center: LonLat): Map {
      const map = new library.Map({
        container,
        style: basemapStyle(),
        center,
        zoom: 12.3,
        minZoom: 10,
        maxZoom: 18,
        maxBounds: [
          [-122.75, 37.55],
          [-122.15, 37.98],
        ],
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      map.touchZoomRotate.disableRotation();
      map.addControl(new library.NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(
        new library.AttributionControl({
          compact: true,
          customAttribution: 'Overture Maps Foundation, © OpenStreetMap contributors',
        }),
        'bottom-right',
      );
      return map;
    },
    createMarker(element: HTMLElement, at: LonLat, map: Map): Marker {
      return new library.Marker({ element }).setLngLat(at).addTo(map);
    },
    fit(map: Map, points: LonLat[], maxZoom: number) {
      map.fitBounds(boundsOf(points), { padding: padding(map), maxZoom, duration: 0 });
    },
    /** Close enough to follow the walk street by street. */
    frame(map: Map, points: LonLat[]) {
      map.fitBounds(boundsOf(points), { padding: padding(map), maxZoom: 16, duration: 0 });
    },
  };
}
