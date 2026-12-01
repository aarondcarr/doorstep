/** Static geocoding over the address and place-name shards. */
import { readJson, type ReadAsset } from './assets';
import {
  addressShard,
  nameShard,
  normalizeName,
  normalizeStreet,
  SHORT_SUFFIXES,
} from './normalize';

export type Query =
  | { kind: 'address'; number: string; street: string; text: string }
  | { kind: 'name'; name: string }
  | { kind: 'intersection' }
  | { kind: 'empty' };

export interface Match {
  label: string;
  lon: number;
  lat: number;
  /** The query named exactly this address or place. */
  exact: boolean;
  /** Set when the match is a park's land-use polygon. */
  park?: boolean;
}

export type SearchResult =
  | { status: 'ok'; kind: 'address' | 'place'; matches: Match[] }
  | { status: 'no_result'; reason: 'empty' | 'intersection' | 'not_found' };

type AddressRow = [number: string, street: string, lon: number, lat: number];
type NameRow = [name: string, category: string, lon: number, lat: number];

interface ShardIndex {
  shards: Record<string, number>;
  /** Row count of park-areas.json, when the index has one. */
  parkAreas?: number;
}

/** "Dolores Park", "Alamo Square", and the same while still typing "park". */
const PARK_QUERY = /\b(PARKS?|PLAYGROUND|GARDENS?|SQUARE)\b|\b(PA|PAR)$/;
const PARK_CATEGORIES = new Set(['park', 'dog_park', 'playground']);

const ZIP = /[\s,]+94\d{3}(-\d{4})?$/;
const CITY = /[\s,]+(san francisco|sf)([\s,]+(ca|california))?$/i;
const STATE = /,\s*(ca|california)$/i;
const UNIT = /[\s,]*(#\s*[\w-]+|\b(apt|apartment|unit|suite|ste)\b\.?\s*#?\s*[\w-]+)$/i;
const HOUSE = /^(\d+[a-z]?)(?:\s*-\s*\d+)?\s+(.+)$/i;

function looksLikeStreet(part: string): boolean {
  const last = normalizeStreet(part).split(' ').at(-1) ?? '';
  return SHORT_SUFFIXES.has(last) || /^\d+(ST|ND|RD|TH)$/.test(last);
}

export function parseQuery(input: string): Query {
  let text = input.trim().replace(/[\s,]+(usa|united states)$/i, '').replace(ZIP, '');
  const numbered = /^\d+[a-z]?(\s*-\s*\d+)?\s/i.test(text);
  // Without a house number only strip a city set off by a comma, so that
  // names such as "University of San Francisco" survive.
  if (numbered || /,\s*(san francisco|sf)\b/i.test(text)) text = text.replace(CITY, '');
  text = text.replace(STATE, '').trim();
  if (!normalizeName(text)) return { kind: 'empty' };

  if (!numbered) {
    const sides = text.split(/\s*(?:&|@|\band\b|\bat\b)\s*/i).filter(Boolean);
    if (sides.length === 2 && sides.some(looksLikeStreet)) return { kind: 'intersection' };
    return { kind: 'name', name: normalizeName(text) };
  }

  let address = text;
  while (UNIT.test(address)) address = address.replace(UNIT, '');
  address = address.split(',')[0].trim();
  const house = HOUSE.exec(address);
  const street = house ? normalizeStreet(house[2]) : '';
  if (!house || !street) return { kind: 'name', name: normalizeName(text) };
  return { kind: 'address', number: house[1].toUpperCase(), street, text: normalizeName(address) };
}

/** Edit distance counting a swap of neighbours as one edit. */
export function editDistance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, rows[i - 2][j - 2] + 1);
      }
      rows[i].push(value);
    }
  }
  return rows[a.length][b.length];
}

/** 0 exact, 1 whole-word prefix, 2 partial prefix, 3 typo, null no match. */
function matchQuality(candidate: string, query: string): number | null {
  if (candidate === query) return 0;
  if (candidate.startsWith(`${query} `)) return 1;
  if (candidate.startsWith(query)) return 2;
  const allowed = query.length > 8 ? 2 : query.length > 4 ? 1 : 0;
  // Numbered streets are never "typos" of each other.
  if (allowed === 0 || /\d/.test(query)) return null;
  if (Math.abs(candidate.length - query.length) > allowed) return null;
  return editDistance(candidate, query) <= allowed ? 3 : null;
}

/** Typo matches only count when nothing matches properly. */
function dropTypos<T extends { quality: number }>(hits: T[]): T[] {
  return hits.some((h) => h.quality < 3) ? hits.filter((h) => h.quality < 3) : hits;
}

const titleCase = (text: string) =>
  text.toLowerCase().replace(/(^|\s)([a-z])/g, (_, gap: string, c: string) => gap + c.toUpperCase());

export class SearchIndex {
  private readonly cache = new Map<string, Promise<unknown>>();

  constructor(private readonly read: ReadAsset) {}

  private load<T>(path: string): Promise<T> {
    let entry = this.cache.get(path);
    if (!entry) {
      entry = readJson<T>(this.read, path);
      this.cache.set(path, entry);
      // A failed load (flaky network) must be retryable.
      entry.catch(() => this.cache.delete(path));
    }
    return entry as Promise<T>;
  }

  private async shard<T>(folder: 'addr' | 'names', key: string): Promise<T[]> {
    const index = await this.load<ShardIndex>(`${folder}/index.json`);
    return Object.hasOwn(index.shards, key) ? this.load<T[]>(`${folder}/${key}.json`) : [];
  }

  private async addresses(number: string, street: string, limit: number): Promise<Match[]> {
    const rows = await this.shard<AddressRow>('addr', addressShard(street));
    const qualities = new Map<string, number | null>();
    const wanted = parseInt(number, 10);
    const hits = rows.flatMap((row) => {
      let quality = qualities.get(row[1]);
      if (quality === undefined) qualities.set(row[1], (quality = matchQuality(row[1], street)));
      if (quality === null) return [];
      // "402A" is one step from "402".
      const gap = row[0] === number ? 0 : Math.abs(parseInt(row[0], 10) - wanted) + 0.5;
      return [{ row, quality, gap: Number.isNaN(gap) ? Infinity : gap }];
    });
    return dropTypos(hits)
      .sort((a, b) => a.quality - b.quality || a.gap - b.gap || a.row[1].localeCompare(b.row[1]))
      .slice(0, limit)
      .map(({ row, quality, gap }) => ({
        label: `${row[0]} ${titleCase(row[1])}`,
        lon: row[2],
        lat: row[3],
        exact: gap === 0 && quality <= 1,
      }));
  }

  /**
   * Park polygons whose name starts with the query at any word: people say
   * "Dolores Park" for "Mission Dolores Park".
   */
  private async parks(name: string): Promise<Match[]> {
    const index = await this.load<ShardIndex>('names/index.json');
    if (!index.parkAreas || name.length < 3) return [];
    const rows = await this.load<NameRow[]>('names/park-areas.json');
    const hits = rows.flatMap((row) => {
      const normalized = normalizeName(row[0]);
      if (!` ${normalized}`.includes(` ${name}`)) return [];
      const quality = normalized === name ? 0 : normalized.startsWith(name) ? 1 : 2;
      return [{ row, quality, length: normalized.length }];
    });
    // Stable sort: the file lists larger parks first.
    return hits
      .sort((a, b) => a.quality - b.quality || a.length - b.length)
      .map(({ row, quality }) => ({
        label: row[0],
        lon: row[2],
        lat: row[3],
        exact: quality === 0,
        park: true,
      }));
  }

  private async names(name: string, limit: number): Promise<Match[]> {
    if (!name) return [];
    const parks = await this.parks(name);
    const parkFirst = parks.length > 0 && PARK_QUERY.test(name);
    let rows = await this.shard<NameRow>('names', nameShard(name));
    // Park point places are often in the wrong spot; a polygon beats them.
    if (parkFirst) rows = rows.filter((row) => !PARK_CATEGORIES.has(row[1]));
    const hits = rows.flatMap((row) => {
      const normalized = normalizeName(row[0]);
      const quality = matchQuality(normalized, name);
      return quality === null ? [] : [{ row, quality, length: normalized.length }];
    });
    // The sort is stable and shards are written most confident first.
    const points: Match[] = dropTypos(hits)
      .sort((a, b) => a.quality - b.quality || (a.quality === 0 ? 0 : a.length - b.length))
      .map(({ row, quality }) => ({ label: row[0], lon: row[2], lat: row[3], exact: quality === 0 }));
    return (parkFirst ? [...parks, ...points] : [...points, ...parks]).slice(0, limit);
  }

  async search(input: string, limit = 8): Promise<SearchResult> {
    const query = parseQuery(input);
    if (query.kind === 'empty' || query.kind === 'intersection') {
      return { status: 'no_result', reason: query.kind === 'empty' ? 'empty' : 'intersection' };
    }
    if (query.kind === 'address') {
      const matches = await this.addresses(query.number, query.street, limit);
      if (matches.length > 0) return { status: 'ok', kind: 'address', matches };
    }
    let matches = await this.names(query.kind === 'name' ? query.name : query.text, limit);
    if (matches.length === 0 && query.kind === 'address') {
      // "1 Ferry Building": no such address, but the place is known. The house
      // number was ignored, so nothing here counts as an exact match.
      matches = (await this.names(query.street, limit)).map((m) => ({ ...m, exact: false }));
    }
    return matches.length > 0
      ? { status: 'ok', kind: 'place', matches }
      : { status: 'no_result', reason: 'not_found' };
  }
}
