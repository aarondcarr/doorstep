/** The worker's engine on the synthetic fixture. */
import { describe, expect, it } from 'vitest';
import { Engine } from '../src/app/engine';
import type { RouteSettings } from '../src/app/types';
import { A, B, C, tiny } from './helpers';

const settings: RouteSettings = { errands: ['gym', 'library'], pace: 'typical', avoidStairs: false };

async function engine() {
  return new Engine((await tiny()).assets);
}

describe('engine', () => {
  it('returns each errand with its places, paths and source details', async () => {
    const result = (await engine()).route(A, settings);
    if (result.status !== 'ok') throw new Error(result.status);
    const [gym, library] = result.errands;
    expect(gym.options[0]).toMatchObject({ name: 'Test Gym', category: 'gym', sources: ['synthetic'] });
    expect(gym.options[0].path[0]).toEqual(A);
    // The drawn walk ends at the place itself.
    expect(gym.options[0].path.at(-1)).toEqual([gym.options[0].lon, gym.options[0].lat]);
    expect(library).toEqual({ errand: 'library', options: [], countWithin10: 0 });
  });

  it('leaves steps out of the walk and the walkshed when avoiding stairs', async () => {
    const routing = await engine();
    const [stairs, flat] = [false, true].map((avoidStairs) => {
      const result = routing.route(A, { ...settings, avoidStairs });
      if (result.status !== 'ok') throw new Error(result.status);
      return result;
    });
    expect(flat.errands[0].options[0].seconds).toBeGreaterThan(stairs.errands[0].options[0].seconds);
    const direct = (lines: typeof stairs.walkshed) =>
      lines.flat().some((line) => line.length === 2 && String(line) === String([B, C]));
    expect(direct(stairs.walkshed)).toBe(true);
    expect(direct(flat.walkshed)).toBe(false);
  });

  it('marks a park where the walk meets it, not at its centre', async () => {
    const result = (await engine()).route(A, { ...settings, errands: ['park'] });
    if (result.status !== 'ok') throw new Error(result.status);
    const [park] = result.errands[0].options;
    expect([park.lon, park.lat]).toEqual(C);
    expect(park.path.at(-1)).toEqual(C);
  });

  it('labels a pin and refuses points outside the city', async () => {
    const routing = await engine();
    expect(routing.locate(A)).toEqual({ status: 'ok', label: 'Pin on Alpha St' });
    expect(routing.locate([-122, 37])).toEqual({ status: 'out_of_area' });
    expect(routing.route([-122, 37], settings)).toEqual({ status: 'out_of_area' });
  });
});
