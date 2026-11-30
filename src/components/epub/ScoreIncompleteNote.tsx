import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/utils/cn';
import { scoreIncompleteLabel, type ScoreCompleteness } from '@/utils/epubScoreCompleteness';

interface ScoreIncompleteNoteProps {
  completeness: ScoreCompleteness | undefined;
  className?: string;
}

/**
 * "Score incomplete: Ace not run (reason)", shown next to an EPUB audit
 * score whose checks didn't all run. Renders nothing for a complete score.
 */
export const ScoreIncompleteNote: React.FC<ScoreIncompleteNoteProps> = ({ completeness, className }) => {
  if (!completeness) return null;
  const label = scoreIncompleteLabel(completeness);
  if (!label) return null;
  return (
    <p
      className={cn('inline-flex items-center gap-1 text-sm font-medium text-amber-800', className)}
      data-testid="score-incomplete"
    >
      <AlertTriangle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </p>
  );
};
