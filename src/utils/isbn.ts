/**
 * ISBN-13 checks for the EPUB ISBN field (EPUB-from-certified-PDF). Mirrors
 * ninja-backend's epub-from-pdf/epub-settings.ts, which is the real check:
 * this only lets the form flag a typo before the request is sent.
 */

/** True for a 13-digit ISBN (978/979 prefix) whose check digit is correct. */
export function isValidIsbn13(digits: string): boolean {
  if (!/^97[89]\d{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(digits[12]);
}

/**
 * Accepts the forms people paste ("978-1-23456-789-7", "ISBN 978 1 23456
 * 789 7", "ISBN-13: 9781234567897") and returns the bare 13 digits, or null
 * when it isn't a valid ISBN-13.
 */
export function normalizeIsbn13(raw: string): string | null {
  const stripped = raw.trim().replace(/^isbn(-?13)?:?/i, '').replace(/[\s-]/g, '');
  return isValidIsbn13(stripped) ? stripped : null;
}
