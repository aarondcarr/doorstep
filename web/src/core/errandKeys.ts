/** Must match the keys of ERRANDS in pipeline/place_rules.py. */
export const ERRAND_KEYS = [
  'grocery', 'pharmacy', 'coffee', 'park', 'laundromat', 'gym',
  'elementary_school', 'preschool', 'playground', 'dog_park', 'library',
  'post_office', 'hardware', 'vet', 'bakery', 'farmers_market', 'urgent_care',
] as const;

export type ErrandKey = (typeof ERRAND_KEYS)[number];

export const DEFAULT_ERRANDS: ErrandKey[] = [
  'grocery', 'pharmacy', 'coffee', 'park', 'laundromat', 'gym',
];

export const PACES = { relaxed: 1.0, typical: 1.3, brisk: 1.6 } as const;
export type PaceName = keyof typeof PACES;

export const DEFAULT_CUTOFF_SECONDS = 20 * 60;
