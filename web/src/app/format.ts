/** Words and numbers shown to people. */
import { displayMinutes } from '../core/compare';
import { PACES, type ErrandKey, type PaceName } from '../core/errandKeys';

export const ERRAND_LABELS: Record<ErrandKey, string> = {
  grocery: 'Grocery',
  pharmacy: 'Pharmacy',
  coffee: 'Coffee',
  park: 'Park',
  laundromat: 'Laundromat',
  gym: 'Gym',
  elementary_school: 'Elementary school',
  preschool: 'Preschool',
  playground: 'Playground',
  dog_park: 'Dog park',
  library: 'Library',
  post_office: 'Post office',
  hardware: 'Hardware',
  vet: 'Vet',
  bakery: 'Bakery',
  farmers_market: 'Farmers market',
  urgent_care: 'Urgent care',
};

export const PACE_LABELS: Record<PaceName, string> = {
  relaxed: 'Relaxed',
  typical: 'Typical',
  brisk: 'Brisk',
};

export function minutesText(seconds: number): string {
  const minutes = displayMinutes(seconds);
  return minutes === 0 ? '<1' : String(minutes);
}

/** Below this a walk's climb is not worth a number. */
export const MIN_CLIMB_METERS = 2;

/** Whole metres of climb and descent; null where too little to mention. */
export function climbFigures(ascentMeters: number, descentMeters: number) {
  const figure = (meters: number) => (meters < MIN_CLIMB_METERS ? null : Math.round(meters));
  return { climb: figure(ascentMeters), descent: figure(descentMeters) };
}

export function paceText(pace: PaceName): string {
  const mph = (PACES[pace] * 2.23694).toFixed(1);
  return `a ${pace} pace (${mph} mph)`;
}
