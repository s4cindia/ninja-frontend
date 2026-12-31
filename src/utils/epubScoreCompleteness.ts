/**
 * Whether an EPUB audit's score covers every check.
 *
 * The backend marks a score incomplete when Ace didn't run
 * (`scoreComplete: false`, `scoreIncompleteReason: "Ace not run (<reason>)"`).
 * Such a score must never be shown as a plain score.
 *
 * Audits from before those fields existed: an EPUB audit output always
 * has `aceResult`, and `null` there means Ace didn't run either.
 */
export interface ScoreCompleteness {
  complete: boolean;
  /** Why it's incomplete, e.g. "Ace not run (timeout)". */
  reason?: string;
}

export function epubScoreCompleteness(output: unknown): ScoreCompleteness {
  if (!output || typeof output !== 'object') return { complete: true };
  const o = output as Record<string, unknown>;
  if (o.scoreComplete === false) {
    const reason = typeof o.scoreIncompleteReason === 'string' && o.scoreIncompleteReason.trim()
      ? o.scoreIncompleteReason
      : 'Ace not run';
    return { complete: false, reason };
  }
  if (o.scoreComplete === true) return { complete: true };
  if ('aceResult' in o && o.aceResult === null && 'combinedIssues' in o) {
    return { complete: false, reason: 'Ace result missing' };
  }
  return { complete: true };
}

/** The text shown next to an incomplete score. */
export function scoreIncompleteLabel(completeness: ScoreCompleteness): string | null {
  return completeness.complete ? null : `Score incomplete: ${completeness.reason ?? 'Ace not run'}`;
}
