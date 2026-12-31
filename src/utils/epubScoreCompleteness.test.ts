import { describe, it, expect } from 'vitest';
import { epubScoreCompleteness, scoreIncompleteLabel } from './epubScoreCompleteness';

describe('epubScoreCompleteness', () => {
  it('is incomplete, with the backend reason, when the audit says so', () => {
    expect(epubScoreCompleteness({ score: 92, scoreComplete: false, scoreIncompleteReason: 'Ace not run (timeout)' }))
      .toEqual({ complete: false, reason: 'Ace not run (timeout)' });
  });

  it('falls back to "Ace not run" when the reason is missing', () => {
    expect(epubScoreCompleteness({ scoreComplete: false })).toEqual({ complete: false, reason: 'Ace not run' });
  });

  it('is complete when the audit says Ace ran', () => {
    expect(epubScoreCompleteness({ score: 80, scoreComplete: true, aceResult: null, combinedIssues: [] })).toEqual({ complete: true });
  });

  it('treats an older EPUB audit with no Ace result as incomplete', () => {
    expect(epubScoreCompleteness({ score: 100, aceResult: null, combinedIssues: [] }))
      .toEqual({ complete: false, reason: 'Ace result missing' });
  });

  it('leaves other outputs alone (older audits with an Ace result, PDF outputs, nothing at all)', () => {
    expect(epubScoreCompleteness({ score: 70, aceResult: { violations: [] }, combinedIssues: [] })).toEqual({ complete: true });
    expect(epubScoreCompleteness({ score: 70 })).toEqual({ complete: true });
    expect(epubScoreCompleteness(null)).toEqual({ complete: true });
  });
});

describe('scoreIncompleteLabel', () => {
  it('says why the score is incomplete, and nothing for a complete one', () => {
    expect(scoreIncompleteLabel({ complete: false, reason: 'Ace not run (unreachable)' })).toBe('Score incomplete: Ace not run (unreachable)');
    expect(scoreIncompleteLabel({ complete: true })).toBeNull();
  });
});
