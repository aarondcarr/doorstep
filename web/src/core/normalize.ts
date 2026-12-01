/** Text normalization. Must stay in step with pipeline/common.py. */

const SUFFIXES: Record<string, string> = {
  STREET: 'ST',
  AVENUE: 'AVE',
  AV: 'AVE',
  BOULEVARD: 'BLVD',
  DRIVE: 'DR',
  ROAD: 'RD',
  COURT: 'CT',
  PLACE: 'PL',
  LANE: 'LN',
  TERRACE: 'TER',
  CIRCLE: 'CIR',
  HIGHWAY: 'HWY',
  ALLEY: 'ALY',
  PLAZA: 'PLZ',
};
export const SHORT_SUFFIXES = new Set([...Object.values(SUFFIXES), 'WAY']);

function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/['’.]/g, '')
    .replace(/&/g, ' AND ')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

function ordinal(n: number): string {
  if (n % 100 >= 10 && n % 100 <= 20) return `${n}TH`;
  return `${n}${['TH', 'ST', 'ND', 'RD'][n % 10] ?? 'TH'}`;
}

export function normalizeStreet(street: string): string {
  const out = words(street);
  if (out.length === 0) return '';
  if (out[0] === 'DOCTOR') out[0] = 'DR';
  const last = out.length - 1;
  if (last > 0) out[last] = SUFFIXES[out[last]] ?? out[last];
  for (let i = 0; i < out.length; i++) {
    if (/^0\d*(ST|ND|RD|TH)$/.test(out[i])) out[i] = out[i].replace(/^0+/, '');
    else if (/^\d+$/.test(out[i]) && SHORT_SUFFIXES.has(out[i + 1] ?? '')) {
      out[i] = ordinal(Number(out[i]));
    }
  }
  return out.join(' ');
}

export function normalizeName(name: string): string {
  const out = words(name);
  return (out.length > 1 && out[0] === 'THE' ? out.slice(1) : out).join(' ');
}

export function addressShard(street: string): string {
  return `${street.slice(0, 2).replace(/ /g, '_')}__`.slice(0, 2);
}

export function nameShard(normalized: string): string {
  const first = normalized.slice(0, 1);
  return /^[A-Z0-9]$/.test(first) ? first : '_';
}
