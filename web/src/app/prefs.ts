/** The reader's errand picks, remembered on this device. A link's picks win. */
import { ERRAND_KEYS, type ErrandKey } from '../core/errandKeys';
import { decodeState, type AppState } from '../core/url';

export const ERRANDS_STORAGE = 'doorstep.errands';

function loadErrands(): ErrandKey[] | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(ERRANDS_STORAGE) ?? 'null');
    // The catalogue's order, ignoring anything unknown.
    return Array.isArray(stored) ? ERRAND_KEYS.filter((key) => stored.includes(key)) : null;
  } catch {
    // Storage is blocked, or the value is not ours.
    return null;
  }
}

export function saveErrands(errands: readonly ErrandKey[]): void {
  try {
    window.localStorage.setItem(ERRANDS_STORAGE, JSON.stringify(errands));
  } catch {
    // Private mode or a full quota: the URL still carries the picks.
  }
}

export function initialState(query: string): AppState {
  const state = decodeState(query);
  if (new URLSearchParams(query).has('e')) return state;
  return { ...state, errands: loadErrands() ?? state.errands };
}
