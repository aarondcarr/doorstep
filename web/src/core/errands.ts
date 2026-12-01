/** Nearest place per errand, given one route's walking times. */
import type { Assets } from './assets';
import { isNearby } from './compare';
import type { ErrandKey } from './errandKeys';
import { pathTo, type Path } from './path';
import type { Route } from './route';

export type ErrandResult =
  | {
      status: 'found';
      errand: ErrandKey;
      id: string;
      name: string;
      lon: number;
      lat: number;
      seconds: number;
      countWithin10: number;
      path: Path;
    }
  | { status: 'none_within'; errand: ErrandKey; cutoffMin: number };

interface Candidate {
  id: string;
  name: string;
  lon: number;
  lat: number;
  node: number;
  seconds: number;
}

function candidates(assets: Assets, route: Route, errand: ErrandKey): Candidate[] {
  const found: Candidate[] = [];
  for (const { id, name, lon, lat, node, snapMeters, errand: key } of assets.places) {
    if (key !== errand) continue;
    const seconds = route.seconds[node] + snapMeters / route.paceMps;
    found.push({ id, name, lon, lat, node, seconds });
  }
  // Parks count as reached at whichever point of their edge is closest. A park
  // split into several polygons carries one shared polygon id (`group`) and is
  // counted once, at its closest part. Names are never the key: many are "Park".
  const parks = new Map<string, Candidate>();
  for (const { id, group, name, lon, lat, nodes, snapMeters, errand: key } of assets.parks) {
    if (key !== errand || nodes.length === 0) continue;
    let node = nodes[0];
    for (const other of nodes) if (route.seconds[other] < route.seconds[node]) node = other;
    const seconds = route.seconds[node] + snapMeters / route.paceMps;
    const park = group ?? id;
    const known = parks.get(park);
    if (!known || seconds < known.seconds) parks.set(park, { id, name, lon, lat, node, seconds });
  }
  return [...found, ...parks.values()].filter((c) => c.seconds <= route.cutoffSeconds);
}

export interface Nearest {
  errand: ErrandKey;
  /** Closest first; empty when nothing is within the cutoff. */
  options: (Candidate & { path: Path })[];
  countWithin10: number;
}

/** The nearest few places for one errand, so a reader can skip a wrong one. */
export function nearestOptions(
  assets: Assets,
  route: Route,
  errand: ErrandKey,
  limit = 3,
): Nearest {
  const reachable = candidates(assets, route, errand).sort((a, b) => a.seconds - b.seconds);
  const options = reachable
    .slice(0, limit)
    .map((c) => ({ ...c, path: pathTo(route, assets.graph, assets.geometry, c.node) }));
  return {
    errand,
    options,
    countWithin10: reachable.filter((c) => isNearby(c.seconds)).length,
  };
}

export function findErrands(
  assets: Assets,
  route: Route,
  errands: readonly ErrandKey[],
): ErrandResult[] {
  return errands.map((errand) => {
    const { options, countWithin10 } = nearestOptions(assets, route, errand, 1);
    if (options.length === 0) {
      return { status: 'none_within', errand, cutoffMin: route.cutoffSeconds / 60 };
    }
    const { id, name, lon, lat, seconds, path } = options[0];
    return { status: 'found', errand, id, name, lon, lat, seconds, countWithin10, path };
  });
}
