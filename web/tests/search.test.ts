/**
 * Search over a hand-made index. Coordinates here are placeholders: these tests
 * cover parsing and ranking, not Overture data.
 */
import { describe, expect, it } from 'vitest';
import cases from '../../pipeline/tests/normalize_cases.json';
import { addressShard, nameShard, normalizeName, normalizeStreet } from '../src/core/normalize';
import { parseQuery, SearchIndex } from '../src/core/search';

const ADDRESSES = [
  ['402', '43RD AVE'], ['410', '43RD AVE'], ['398', '43RD AVE'], ['402', '43RD ST'],
  ['3420', '20TH ST'], ['3400', '20TH ST'], ['3420', '20TH AVE'],
  ['2000', 'FILLMORE ST'], ['2010', 'FILLMORE ST'], ['1900', 'FILLMORE ST'],
  ['1', 'DR CARLTON B GOODLETT PL'], ['100', 'MISSION ST'], ['100', 'MISSION BAY BLVD'],
  ['5', 'THE EMBARCADERO'], ['8', 'THE EMBARCADERO'],
];
const NAMES = [
  'Ferry Building', 'Ferry Building Marketplace', 'Ferry Plaza Farmers Market',
  'The Embarcadero Center', 'Salesforce Tower', 'University of San Francisco',
  'Bi-Rite Market & Creamery', 'Café Réveille',
];

function memoryFiles() {
  const files: Record<string, unknown> = {};
  const fill = (folder: string, rows: unknown[][], key: (row: unknown[]) => string) => {
    const shards: Record<string, unknown[][]> = {};
    for (const row of rows) (shards[key(row)] ??= []).push(row);
    for (const [name, entries] of Object.entries(shards)) files[`${folder}/${name}.json`] = entries;
    files[`${folder}/index.json`] = {
      shards: Object.fromEntries(Object.entries(shards).map(([k, v]) => [k, v.length])),
    };
  };
  fill('addr', ADDRESSES.map(([n, s]) => [n, s, -122.4, 37.7]), (r) => addressShard(r[1] as string));
  fill('names', NAMES.map((n) => [n, 'poi', -122.4, 37.7]), (r) =>
    nameShard(normalizeName(r[0] as string)),
  );
  return files;
}

const files = memoryFiles();
const requested: string[] = [];
const index = new SearchIndex(async (path) => {
  requested.push(path);
  if (!(path in files)) throw new Error(`missing ${path}`);
  return new TextEncoder().encode(JSON.stringify(files[path])).buffer as ArrayBuffer;
});

describe('normalization matches the pipeline', () => {
  it.each(cases.street)('street %s', (raw, expected) => {
    expect(normalizeStreet(raw)).toBe(expected);
  });
  it.each(cases.name)('name %s', (raw, expected) => {
    expect(normalizeName(raw)).toBe(expected);
  });
});

describe('search ranking table', () => {
  // [query, kind of result, first label]
  it.each([
    ['402 43rd Ave', 'address', '402 43rd Ave'],
    ['402 43RD AVENUE', 'address', '402 43rd Ave'],
    ['402 43 Ave', 'address', '402 43rd Ave'],
    ['3420 20th street', 'address', '3420 20th St'],
    ['3420 20th St', 'address', '3420 20th St'],
    ['2000 Fillmore St', 'address', '2000 Fillmore St'],
    ['2000 Fillmore St #3', 'address', '2000 Fillmore St'],
    ['2000 Fillmore St Apt 4B', 'address', '2000 Fillmore St'],
    ['2000 Fillmore St, Unit 12, San Francisco, CA 94115', 'address', '2000 Fillmore St'],
    ['2000 Fillmore St San Francisco CA 94115-1234', 'address', '2000 Fillmore St'],
    ['2000 Fillmore St 94115', 'address', '2000 Fillmore St'],
    ['2000 fillmore', 'address', '2000 Fillmore St'],
    ['2004 Fillmore St', 'address', '2000 Fillmore St'],
    ['2000-2004 Fillmore St', 'address', '2000 Fillmore St'],
    ['1 Dr Carlton B Goodlett Pl', 'address', '1 Dr Carlton B Goodlett Pl'],
    ['1 Dr. Carlton B. Goodlett Place', 'address', '1 Dr Carlton B Goodlett Pl'],
    ['1 Doctor Carlton B Goodlett Pl', 'address', '1 Dr Carlton B Goodlett Pl'],
    ['2000 Filmore St', 'address', '2000 Fillmore St'],
    ['2000 Fillmroe St', 'address', '2000 Fillmore St'],
    ['100 Mission St', 'address', '100 Mission St'],
    ['5 The Embarcadero', 'address', '5 The Embarcadero'],
    ['Ferry Building', 'place', 'Ferry Building'],
    ['the ferry building', 'place', 'Ferry Building'],
    ['Ferry Building, San Francisco', 'place', 'Ferry Building'],
    ['1 Ferry Building', 'place', 'Ferry Building'],
    ['ferry plaza', 'place', 'Ferry Plaza Farmers Market'],
    ['Salesforce Tow', 'place', 'Salesforce Tower'],
    ['Salesforse Tower', 'place', 'Salesforce Tower'],
    ['University of San Francisco', 'place', 'University of San Francisco'],
    ['Bi-Rite Market & Creamery', 'place', 'Bi-Rite Market & Creamery'],
    ['cafe reveille', 'place', 'Café Réveille'],
  ])('%s', async (query, kind, label) => {
    const result = await index.search(query);
    expect(result).toMatchObject({ status: 'ok', kind });
    if (result.status === 'ok') expect(result.matches[0].label).toBe(label);
  });

  it.each([
    ['Mission St & 16th', 'intersection'],
    ['16th and Valencia St', 'intersection'],
    ['', 'empty'],
    ['  ,  ', 'empty'],
    ['Zzyzx Qwerty', 'not_found'],
    ['999 Nowhere Blvd', 'not_found'],
  ])('%j gives no result (%s)', async (query, reason) => {
    expect(await index.search(query)).toEqual({ status: 'no_result', reason });
  });

  it('ranks exact number, then nearest numbers, then other streets', async () => {
    const result = await index.search('402 43rd');
    const labels = result.status === 'ok' ? result.matches.map((m) => m.label) : [];
    expect(labels).toEqual(['402 43rd Ave', '402 43rd St', '398 43rd Ave', '410 43rd Ave']);

    const exact = await index.search('402 43rd Ave');
    const ordered = exact.status === 'ok' ? exact.matches.map((m) => [m.label, m.exact]) : [];
    expect(ordered).toEqual([
      ['402 43rd Ave', true],
      ['398 43rd Ave', false],
      ['410 43rd Ave', false],
    ]);
  });

  it('does not treat one numbered street as a typo of another', async () => {
    expect(await index.search('3420 21st St')).toMatchObject({ status: 'no_result' });
  });

  it('parses house number and street', () => {
    expect(parseQuery('1 Dr Carlton B Goodlett Pl')).toMatchObject({
      kind: 'address', number: '1', street: 'DR CARLTON B GOODLETT PL',
    });
    expect(parseQuery('Ferry Building')).toEqual({ kind: 'name', name: 'FERRY BUILDING' });
  });

  it('fetches each shard once', () => {
    expect(new Set(requested).size).toBe(requested.length);
  });
});

describe('park-like queries', () => {
  // The point places stand where Overture has them: wrong.
  const parkFiles: Record<string, unknown> = {
    'names/index.json': { shards: { D: 3, G: 1 }, parkAreas: 3 },
    'names/D.json': [
      ['Dolores Park', 'park', -122.41, 37.718],
      ['Dolores Park Cafe', 'cafe', -122.426, 37.7614],
      ['Dolores Heights', 'landmark', -122.43, 37.757],
    ],
    'names/G.json': [['Golden Gate Park', 'park', -122.47, 37.8015]],
    'names/park-areas.json': [
      ['Golden Gate Park', 'park', -122.4862, 37.7694],
      ['Mission Dolores Park', 'park', -122.4271, 37.7596],
      ['Alamo Square', 'park', -122.4346, 37.7764],
    ],
  };
  const parks = new SearchIndex(
    async (path) => new TextEncoder().encode(JSON.stringify(parkFiles[path])).buffer as ArrayBuffer,
  );
  const matches = async (query: string) => {
    const result = await parks.search(query);
    return result.status === 'ok' ? result.matches : [];
  };

  it.each([
    ['Dolores Park', 'Mission Dolores Park', 37.7596],
    ['dolores par', 'Mission Dolores Park', 37.7596],
    ['Golden Gate Park', 'Golden Gate Park', 37.7694],
  ])('%s ranks the polygon first', async (query, label, lat) => {
    expect((await matches(query))[0]).toMatchObject({ label, lat, park: true });
  });

  it('drops misplaced park points but keeps other places', async () => {
    const labels = (await matches('Dolores Park')).map((m) => m.label);
    expect(labels).toEqual(['Mission Dolores Park', 'Dolores Park Cafe']);
  });

  it('does not push parks ahead of places for other queries', async () => {
    expect((await matches('Dolores Heights'))[0].label).toBe('Dolores Heights');
  });
});
