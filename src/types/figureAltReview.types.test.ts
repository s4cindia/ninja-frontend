import { describe, it, expect } from 'vitest';
import { reviewCauseLabel } from './figureAltReview.types';

describe('reviewCauseLabel', () => {
  it('labels a draft held below the auto-apply threshold as Low confidence', () => {
    expect(reviewCauseLabel('LOW_CONFIDENCE')).toBe('Low confidence');
  });

  it('reads an unknown or missing cause as Held for review', () => {
    expect(reviewCauseLabel('SOMETHING_NEW')).toBe('Held for review');
    expect(reviewCauseLabel(null)).toBe('Held for review');
    expect(reviewCauseLabel(undefined)).toBe('Held for review');
  });
});
