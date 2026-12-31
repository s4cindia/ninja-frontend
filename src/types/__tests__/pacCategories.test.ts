import { describe, it, expect } from 'vitest';
import { PAC_CATEGORIES, sumPacCategoryFailed, sumPacCategoryPassed, sumPacCategoryWarned, type PacCategoryCount } from '../pacCategories';

describe('pacCategories', () => {
  it('PAC_CATEGORIES has exactly PAC 2026s 11 categories, each with a key and label', () => {
    expect(PAC_CATEGORIES).toHaveLength(11);
    const keys = PAC_CATEGORIES.map((c) => c.key);
    expect(new Set(keys).size).toBe(11);
    for (const { label } of PAC_CATEGORIES) {
      expect(label.length).toBeGreaterThan(0);
    }
  });

  const categories: PacCategoryCount[] = [
    { key: 'pdf_syntax', passed: 10, warned: 1, failed: 2 },
    { key: 'fonts', passed: 0, warned: 0, failed: 3 },
    { key: 'content', passed: 5, warned: 2, failed: 0 },
  ];

  it('sumPacCategoryFailed sums only the failed counts across categories', () => {
    expect(sumPacCategoryFailed(categories)).toBe(5);
  });

  it('sumPacCategoryPassed sums only the passed counts across categories', () => {
    expect(sumPacCategoryPassed(categories)).toBe(15);
  });

  it('sumPacCategoryWarned sums only the warned counts across categories (informational, not part of fail)', () => {
    expect(sumPacCategoryWarned(categories)).toBe(3);
  });

  it('sums to 0 for an empty category list', () => {
    expect(sumPacCategoryFailed([])).toBe(0);
    expect(sumPacCategoryPassed([])).toBe(0);
    expect(sumPacCategoryWarned([])).toBe(0);
  });
});
