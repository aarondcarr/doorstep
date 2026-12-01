/** Search, snapping and routing behind one interface. Runs inside the Web Worker. */
import type { Assets } from '../core/assets';
import { edgePoints, FLAG_STEPS } from '../core/assets';
import { DEFAULT_CUTOFF_SECONDS, PACES, type ErrandKey } from '../core/errandKeys';
import { nearestOptions } from '../core/errands';
import type { LonLat } from '../core/geo';
import { route, type Route } from '../core/route';
import { EdgeIndex, pinLabel, type Snap } from '../core/snap';
import type { Located, OriginRoute, PlaceOption, RouteSettings, Walkshed } from './types';

/** Upper bounds of the walkshed bands, in seconds. */
export const BANDS = [5 * 60, 10 * 60, 15 * 60];

/** Street segments walked in each band, judged by the time halfway along. */
export function walkshed(assets: Assets, walked: Route): Walkshed {
  const { graph, geometry } = assets;
  const bands: Walkshed = [[], [], []];
  for (let edge = 0; edge < graph.edgeCount; edge++) {
    if (walked.avoidStairs && graph.edgeFlags[edge] & FLAG_STEPS) continue;
    const seconds = (walked.seconds[graph.edgeFrom[edge]] + walked.seconds[graph.edgeTo[edge]]) / 2;
    const band = BANDS.findIndex((limit) => seconds <= limit);
    if (band >= 0) bands[band].push(edgePoints(geometry, edge));
  }
  return bands;
}

export class Engine {
  private readonly index: EdgeIndex;
  private readonly details: Map<string, Omit<PlaceDetails, 'id'>>;
  private readonly parkIds: Set<string>;

  constructor(private readonly assets: Assets) {
    this.index = new EdgeIndex(assets.graph, assets.geometry, assets.meta.boundary);
    this.parkIds = new Set(assets.parks.map((park) => park.id));
    this.details = new Map<string, Omit<PlaceDetails, 'id'>>([
      ...assets.places.map(
        ({ id, category, address, sources, confidence }) =>
          [id, { category, address, sources, confidence }] as const,
      ),
      ...assets.parks.map(
        ({ id, errand, sources }) =>
          [id, { category: errand, address: null, sources, confidence: null }] as const,
      ),
    ]);
  }

  private snap(point: LonLat, avoidStairs: boolean): Snap | Exclude<Located, { status: 'ok' }> {
    const snapped = this.index.snap(point, { avoidStairs });
    return snapped.status === 'ok' ? snapped : { status: snapped.status };
  }

  locate(point: LonLat): Located {
    const snapped = this.snap(point, false);
    return snapped.status === 'ok' ? { status: 'ok', label: pinLabel(snapped) } : snapped;
  }

  route(point: LonLat, { errands, pace, avoidStairs }: RouteSettings): OriginRoute {
    const origin = this.snap(point, avoidStairs);
    if (origin.status !== 'ok') return origin;
    const started = performance.now();
    const walked = route(this.assets.graph, origin, {
      cutoffSeconds: DEFAULT_CUTOFF_SECONDS,
      paceMps: PACES[pace],
      avoidStairs,
    });
    const ms = performance.now() - started;
    const result = {
      errands: errands.map((errand: ErrandKey) => {
        const { options, countWithin10 } = nearestOptions(this.assets, walked, errand);
        return {
          errand,
          countWithin10,
          options: options.map(
            ({ id, name, lon, lat, seconds, path }): PlaceOption => {
              // A park is reached where the walk meets its edge; a place has a
              // last hop off the street, which the minutes already include.
              const end = path.points.at(-1)!;
              const at: LonLat = this.parkIds.has(id) ? end : [lon, lat];
              return {
                id,
                name,
                lon: at[0],
                lat: at[1],
                seconds,
                ascentMeters: path.ascentMeters,
                descentMeters: path.descentMeters,
                path: this.parkIds.has(id) ? path.points : [...path.points, at],
                ...this.details.get(id)!,
              };
            },
          ),
        };
      }),
      walkshed: walkshed(this.assets, walked),
    };
    return { status: 'ok', ms, totalMs: performance.now() - started, ...result };
  }
}

type PlaceDetails = Pick<PlaceOption, 'id' | 'category' | 'address' | 'sources' | 'confidence'>;
