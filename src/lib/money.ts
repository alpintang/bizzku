/**
 * Money is stored as integer sen everywhere. 1 ringgit = 100 sen.
 * Never use floating point for money.
 */
export function formatSen(sen: number): string {
  if (!Number.isInteger(sen)) {
    throw new Error(`Money must be an integer number of sen, got ${sen}`);
  }
  const sign = sen < 0 ? '-' : '';
  const abs = Math.abs(sen);
  return `${sign}RM ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Parses "12", "12.5" or "12.50" into sen. Returns null when not valid. */
export function parseRinggitToSen(input: string): number | null {
  const trimmed = input.trim().replace(/,/g, '');
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(trimmed)) return null;
  const [ringgit = '0', cents = ''] = trimmed.split('.');
  return Number(ringgit) * 100 + Number(cents.padEnd(2, '0'));
}

export function lineTotalSen(priceSen: number, quantity: number): number {
  return priceSen * quantity;
}
