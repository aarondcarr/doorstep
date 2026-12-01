import { describe, expect, it } from 'vitest';
import { DEFAULT_ERRANDS } from '../src/core/errandKeys';
import { decodeState, encodeState, type AppState } from '../src/core/url';

describe('URL state', () => {
  it('round-trips three origins and settings', () => {
    const state: AppState = {
      origins: [
        { lat: 37.78, lon: -122.5, label: '402 43rd Ave' },
        { lat: 37.7587, lon: -122.419, label: 'Pin, with comma & ampersand #3' },
        { lat: 37.79, lon: -122.434, label: '' },
      ],
      errands: ['grocery', 'dog_park'],
      pace: 'brisk',
      avoidStairs: true,
    };
    expect(decodeState(encodeState(state))).toEqual(state);
  });

  it('round-trips an empty errand selection', () => {
    const state: AppState = { origins: [], errands: [], pace: 'typical', avoidStairs: false };
    expect(decodeState(encodeState(state))).toEqual(state);
  });

  it('falls back to defaults and ignores junk', () => {
    expect(decodeState('')).toEqual({
      origins: [], errands: DEFAULT_ERRANDS, pace: 'typical', avoidStairs: false,
    });
    const state = decodeState('o=abc&o=999,0,x&o=1,2&o=1,2&o=1,2&o=1,2&e=gym,casino,gym&pace=toString');
    expect(state.origins).toHaveLength(3);
    expect(state.errands).toEqual(['gym']);
    expect(state.pace).toBe('typical');
  });
});
