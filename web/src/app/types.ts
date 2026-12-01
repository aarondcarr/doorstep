/** Messages between the UI and the routing worker. */
import type { ErrandKey, PaceName } from '../core/errandKeys';
import type { LonLat } from '../core/geo';
import type { SearchResult } from '../core/search';

export interface RouteSettings {
  errands: ErrandKey[];
  pace: PaceName;
  avoidStairs: boolean;
}

export interface PlaceOption {
  id: string;
  name: string;
  lon: number;
  lat: number;
  seconds: number;
  /** Climb and descent along that walk. */
  ascentMeters: number;
  descentMeters: number;
  /** The walk from the origin's street point to this place. */
  path: LonLat[];
  category: string;
  address: string | null;
  sources: string[];
  confidence: number | null;
}

export interface ErrandNearest {
  errand: ErrandKey;
  options: PlaceOption[];
  countWithin10: number;
}

/** Street polylines within 5, 10 and 15 minutes. */
export type Walkshed = [LonLat[][], LonLat[][], LonLat[][]];

export type Located = { status: 'ok'; label: string } | { status: 'out_of_area' | 'no_street' };

export type OriginRoute =
  | { status: 'ok'; errands: ErrandNearest[]; walkshed: Walkshed; ms: number; totalMs: number }
  | { status: 'out_of_area' | 'no_street' };

/** What the UI needs from the routing side; a fake stands in for it in tests. */
export interface Backend {
  /** Resolves once the walking network is ready. */
  load(onProgress: (bytes: number) => void): Promise<void>;
  search(query: string): Promise<SearchResult>;
  locate(point: LonLat): Promise<Located>;
  route(point: LonLat, settings: RouteSettings): Promise<OriginRoute>;
  dispose(): void;
}

/** Sent to the worker once, before any request. */
export type Init = { type: 'init'; dataBase: string };

export type Request =
  | { id: number; type: 'load' }
  | { id: number; type: 'search'; query: string }
  | { id: number; type: 'locate'; point: LonLat }
  | { id: number; type: 'route'; point: LonLat; settings: RouteSettings };

export type Reply =
  | { type: 'progress'; bytes: number }
  | { type: 'done'; id: number; value: unknown }
  | { type: 'failed'; id: number; message: string };
