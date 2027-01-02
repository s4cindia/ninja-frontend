import { describe, it, expect } from 'vitest';
import { reviewCauseLabel } from './figureAltReview.types';

describe('reviewCauseLabel', () => {
  it('labels a draft held below the auto-apply threshold as Low confidence', () => {
    expect(reviewCauseLabel('LOW_CONFIDENCE')).toBe('Low confidence');
  });

  it('labels each of the six M4 review causes in plain words for operators', () => {
    expect(reviewCauseLabel('NEEDS_EXPERT')).toBe('Needs a subject expert');
    expect(reviewCauseLabel('NOT_GROUNDED')).toBe('Not grounded in nearby text');
    expect(reviewCauseLabel('OVER_LENGTH')).toBe('Too long');
    expect(reviewCauseLabel('SAFETY_BLOCKED')).toBe('Blocked by content filter');
    expect(reviewCauseLabel('DRAFT_FAILED')).toBe('Draft failed');
    expect(reviewCauseLabel('LONG_DESCRIPTION_REVIEW')).toBe('Long description waiting for acceptance');
  });

  it('reads an unknown or missing cause as Held for review', () => {
    expect(reviewCauseLabel('SOMETHING_NEW')).toBe('Held for review');
    expect(reviewCauseLabel(null)).toBe('Held for review');
    expect(reviewCauseLabel(undefined)).toBe('Held for review');
  });
});
