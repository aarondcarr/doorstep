/** A quiet basemap drawn from Overture's own tiles. */
import type {
  ExpressionSpecification,
  LayerSpecification,
  LineLayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import { appBase } from '../app/base';

/**
 * San Francisco extracts of Overture's 2026-11-18.0 PMTiles (base, transportation,
 * buildings), served from this site. Overture only keeps its two latest releases
 * online, so pointing at its bucket would blank the map after the next releases.
 * Rebuild them with pipeline/tiles.sh.
 */
const tilesBase = (): string => new URL('tiles/2026-11-18.0/', appBase()).href;
const FONT = ['Noto Sans Regular'];
const MAJOR = ['motorway', 'trunk', 'primary', 'secondary'];

/** Darkest is nearest, so the bands still read in grayscale. */
export const BAND_COLORS = ['#06304a', '#12808a', '#7cbf8e'];

const empty = { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } };

const isMajor: ExpressionSpecification = ['in', ['get', 'class'], ['literal', MAJOR]];
const width = (minor: number, major: number): ExpressionSpecification => [
  'interpolate',
  ['exponential', 1.5],
  ['zoom'],
  12,
  ['case', isMajor, major / 3, minor / 3],
  17,
  ['case', isMajor, major * 2, minor * 2],
];

type Color = NonNullable<LineLayerSpecification['paint']>['line-color'];

const road = (id: string, minzoom: number, filter: ExpressionSpecification, color: Color): LayerSpecification => ({
  id,
  type: 'line',
  source: 'transportation',
  'source-layer': 'segment',
  minzoom,
  filter,
  layout: { 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': color, 'line-width': width(2, 5) },
});

const park: ExpressionSpecification = [
  'in',
  ['get', 'subtype'],
  ['literal', ['park', 'recreation', 'cemetery', 'golf', 'horticulture', 'protected']],
];

export function basemapStyle(): StyleSpecification {
  const TILES = tilesBase().replace(/\/$/, '');
  return {
    version: 8,
    glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
    sources: {
      base: { type: 'vector', url: `pmtiles://${TILES}/sf-base.pmtiles` },
      transportation: { type: 'vector', url: `pmtiles://${TILES}/sf-transportation.pmtiles` },
      buildings: { type: 'vector', url: `pmtiles://${TILES}/sf-buildings.pmtiles` },
      walkshed: empty,
      path: empty,
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#eeede7' } },
      { id: 'land-use', type: 'fill', source: 'base', 'source-layer': 'land_use', filter: park, paint: { 'fill-color': '#dde8d3' } },
      {
        id: 'water',
        type: 'fill',
        source: 'base',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#c5d8e2' },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'buildings',
        'source-layer': 'building',
        minzoom: 14,
        paint: { 'fill-color': '#e6e3db' },
      },
      // Below zoom 14 these tiles carry most street lines with no attributes.
      {
        id: 'streets-overview',
        type: 'line',
        source: 'transportation',
        'source-layer': 'segment',
        maxzoom: 14,
        filter: ['!', ['has', 'subtype']],
        paint: {
          'line-color': '#d2cec2',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 1.4],
        },
      },
      road('streets', 10, ['all', ['==', ['get', 'subtype'], 'road'], ['!', ['in', ['get', 'class'], ['literal', ['footway', 'steps', 'path', 'cycleway', 'service']]]]], ['interpolate', ['linear'], ['zoom'], 12, '#bdb8a8', 13.5, '#cbc6b8', 15, '#ffffff']),
      road('paths', 15, ['in', ['get', 'class'], ['literal', ['footway', 'path', 'steps']]], '#dcd8ce'),
      ...BAND_COLORS.map(
        (color, band): LayerSpecification => ({
          id: `walkshed-${band}`,
          type: 'line',
          source: 'walkshed',
          filter: ['==', ['get', 'band'], band],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': color,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.1, 16, 3.5],
          },
        }),
      ),
      {
        id: 'path-casing',
        type: 'line',
        source: 'path',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 9 },
      },
      {
        id: 'path-line',
        type: 'line',
        source: 'path',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#d6246e', 'line-width': 5 },
      },
      {
        id: 'street-names',
        type: 'symbol',
        source: 'transportation',
        'source-layer': 'segment',
        minzoom: 14,
        filter: ['all', ['has', '@name'], ['!', ['in', ['get', 'class'], ['literal', ['footway', 'steps', 'path', 'service']]]]],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', '@name'], 'text-font': FONT, 'text-size': 11 },
        paint: { 'text-color': '#5d5a52', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
      },
    ],
  };
}
