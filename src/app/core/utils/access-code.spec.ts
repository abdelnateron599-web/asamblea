import { describe, expect, it } from 'vitest';
import { isValidAccessCode, normalizeAccessCode } from './access-code';

describe('access code format', () => {
  it('accepts four digits and preserves leading zeroes', () => {
    expect(isValidAccessCode('0042')).toBe(true);
    expect(normalizeAccessCode(' 0042 ')).toBe('0042');
  });

  it('rejects other short, long, or punctuated values', () => {
    expect(isValidAccessCode('042')).toBe(false);
    expect(isValidAccessCode('12345')).toBe(false);
    expect(isValidAccessCode('AB12CD34EF56GH789012')).toBe(false);
    expect(isValidAccessCode('00-42')).toBe(false);
  });
});
