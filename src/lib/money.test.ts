import { describe, expect, it } from 'vitest';
import { formatSen, lineTotalSen, parseRinggitToSen } from './money';

describe('formatSen', () => {
  it('formats whole ringgit with two decimals', () => {
    expect(formatSen(1250)).toBe('RM 12.50');
    expect(formatSen(0)).toBe('RM 0.00');
    expect(formatSen(5)).toBe('RM 0.05');
  });

  it('rejects fractional sen', () => {
    expect(() => formatSen(1.5)).toThrow();
  });
});

describe('parseRinggitToSen', () => {
  it('parses common input', () => {
    expect(parseRinggitToSen('12')).toBe(1200);
    expect(parseRinggitToSen('12.5')).toBe(1250);
    expect(parseRinggitToSen('0.05')).toBe(5);
    expect(parseRinggitToSen('1,200.00')).toBe(120000);
  });

  it('rejects more than two decimals or letters', () => {
    expect(parseRinggitToSen('12.345')).toBeNull();
    expect(parseRinggitToSen('abc')).toBeNull();
    expect(parseRinggitToSen('-3')).toBeNull();
  });
});

describe('lineTotalSen', () => {
  it('multiplies integer sen', () => {
    expect(lineTotalSen(450, 3)).toBe(1350);
  });
});
