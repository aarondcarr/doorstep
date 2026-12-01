/** Shareable state in the query string. */
import { DEFAULT_ERRANDS, ERRAND_KEYS, PACES, type ErrandKey, type PaceName } from './errandKeys';

export interface Origin {
  lat: number;
  lon: number;
  label: string;
}

export interface AppState {
  origins: Origin[];
  errands: ErrandKey[];
  pace: PaceName;
  avoidStairs: boolean;
}

export const MAX_ORIGINS = 3;

export function encodeState(state: AppState): string {
  const params = new URLSearchParams();
  for (const { lat, lon, label } of state.origins.slice(0, MAX_ORIGINS)) {
    params.append('o', `${lat.toFixed(6)},${lon.toFixed(6)},${label}`);
  }
  params.set('e', state.errands.join(','));
  if (state.pace !== 'typical') params.set('pace', state.pace);
  if (state.avoidStairs) params.set('stairs', 'avoid');
  return params.toString();
}

function decodeOrigin(text: string): Origin[] {
  const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(.*))?$/s.exec(text);
  if (!match) return [];
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
  return [{ lat, lon, label: match[3] ?? '' }];
}

/** Tolerates hand-edited links: anything unusable falls back to a default. */
export function decodeState(query: string): AppState {
  const params = new URLSearchParams(query);
  const list = params.get('e');
  const pace = params.get('pace') ?? '';
  return {
    origins: params.getAll('o').flatMap(decodeOrigin).slice(0, MAX_ORIGINS),
    errands:
      list === null
        ? [...DEFAULT_ERRANDS]
        : [...new Set(list.split(','))].filter((key): key is ErrandKey =>
            (ERRAND_KEYS as readonly string[]).includes(key),
          ),
    pace: Object.hasOwn(PACES, pace) ? (pace as PaceName) : 'typical',
    avoidStairs: params.get('stairs') === 'avoid',
  };
}
