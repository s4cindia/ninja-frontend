import { describe, it, expect } from 'vitest';
import { isValidIsbn13, normalizeIsbn13 } from './isbn';

// Synthetic, checksum-valid ISBN-13s only (public repo).
describe('isbn', () => {
  it('accepts valid ISBN-13s and rejects a wrong check digit or prefix', () => {
    expect(isValidIsbn13('9780306406157')).toBe(true);
    expect(isValidIsbn13('9781861972712')).toBe(true);
    expect(isValidIsbn13('9780306406158')).toBe(false);
    expect(isValidIsbn13('1234567890128')).toBe(false);
    expect(isValidIsbn13('978030640615')).toBe(false);
  });

  it('normalises the forms people paste to 13 bare digits', () => {
    expect(normalizeIsbn13('978-0-306-40615-7')).toBe('9780306406157');
    expect(normalizeIsbn13('ISBN 978 1 86197 271 2')).toBe('9781861972712');
    expect(normalizeIsbn13('ISBN-13: 9781861972712')).toBe('9781861972712');
    expect(normalizeIsbn13('  9780306406157 ')).toBe('9780306406157');
    expect(normalizeIsbn13('0-306-40615-2')).toBeNull(); // ISBN-10
    expect(normalizeIsbn13('not an isbn')).toBeNull();
  });
});
