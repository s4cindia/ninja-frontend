/**
 * PdfPhaseStepper
 *
 * Horizontal, at-a-glance header strip showing which of the 5 consolidated
 * phases (see src/utils/pdfPhaseStepper.ts) is running and how long each
 * phase is taking/took. Purely additive next to the existing, far more
 * detailed RemediationChecklist card — this is a summary, not a replacement.
 *
 * Presentational only: phases are computed by derivePhases and passed in
 * as a prop. The one piece of local state here is the per-second re-render
 * for whichever phase has a `liveSince` anchor (Auto Mode's current run) —
 * everything else is a pure function of props.
 */

import { Fragment } from 'react';
import { CheckCircle, Circle, CircleDashed, Loader2 } from 'lucide-react';
import { cn } from '@/utils/cn';
import { formatDuration } from '@/utils/duration';
import { useLiveTick } from '@/hooks/useLiveTick';
import type { Phase, PhaseStatus } from '@/utils/pdfPhaseStepper';

interface PdfPhaseStepperProps {
  phases: Phase[];
  /**
   * Whether to show a "Total: Xm Ys" indicator at all -- the same timestamp
   * the caller already passes as auditResult.createdAt/jobData.createdAt
   * into derivePhases, used here only as an on/off switch (omit to hide the
   * indicator entirely, nothing to anchor from yet). The number itself is
   * the sum of each phase's OWN time (a done phase's durationMs, plus the
   * in-progress phase's live elapsed time when it has a liveSince anchor)
   * -- never wall-clock time since the pipeline started (D-21: previously
   * ticked from this timestamp, which kept counting through an idle gap
   * between phases, e.g. Remediation converged 30 minutes ago but
   * Compliance's manual ACR/PAC step was only just clicked). An idle gap
   * contributes nothing, so Total always equals the sum of the per-phase
   * times actually shown below.
   */
  pipelineStartedAt?: string | null;
}

function StatusIcon({ status }: { status: PhaseStatus }) {
  switch (status) {
    case 'done':
      return <CheckCircle className="h-5 w-5 text-green-600 shrink-0" />;
    case 'in-progress':
      return <Loader2 className="h-5 w-5 text-blue-600 shrink-0 animate-spin" />;
    case 'action-needed':
      // Deliberately not animated -- nothing is actively running, this
      // phase is waiting on the operator's next click (see PhaseStatus's
      // own doc comment in pdfPhaseStepper.ts).
      return <CircleDashed className="h-5 w-5 text-amber-600 shrink-0" />;
    default:
      return <Circle className="h-5 w-5 text-gray-300 shrink-0" />;
  }
}

const LABEL_COLOR: Record<PhaseStatus, string> = {
  done: 'text-gray-900',
  'in-progress': 'text-blue-700',
  'action-needed': 'text-amber-700',
  'not-started': 'text-gray-400',
};

export function PdfPhaseStepper({ phases, pipelineStartedAt }: PdfPhaseStepperProps) {
  const hasLiveAnchor = phases.some(p => p.status === 'in-progress' && !!p.liveSince);
  const now = useLiveTick(hasLiveAnchor);

  // Total = the sum of each phase's own displayed time, never wall-clock
  // time since the pipeline started. A phase sitting in `not-started`
  // (queued) or `action-needed` (waiting on the operator's next click)
  // contributes nothing, and neither does an `in-progress` phase with no
  // liveSince anchor to tick from (nothing to count rather than a guess) --
  // so an idle gap between phases never inflates the total, and it always
  // equals the sum of the per-phase times actually shown below (D-21).
  // Unlike the old wall-clock-anchored design, this needs no "mounted on an
  // already-finished pipeline" guard: it is a pure function of durationMs/
  // liveSince, never Date.now()-at-mount, so there is nothing to backdate.
  const totalElapsedMs = phases.reduce((sum, p) => {
    if (p.status === 'done' && p.durationMs != null) return sum + p.durationMs;
    if (p.status === 'in-progress' && p.liveSince) {
      return sum + Math.max(0, now - new Date(p.liveSince).getTime());
    }
    return sum;
  }, 0);
  const totalLabel = pipelineStartedAt && (totalElapsedMs > 0 || hasLiveAnchor)
    ? formatDuration(totalElapsedMs)
    : undefined;

  return (
    <div
      className="flex items-center gap-1 px-6 py-3 bg-white border-b border-gray-200 overflow-x-auto"
      data-testid="pdf-phase-stepper"
    >
      {phases.map((phase, idx) => {
        const liveMs = phase.liveSince ? now - new Date(phase.liveSince).getTime() : undefined;
        const timeLabel = liveMs != null && liveMs >= 0
          ? formatDuration(liveMs)
          : phase.durationMs != null
            ? formatDuration(phase.durationMs)
            : undefined;

        return (
          <Fragment key={phase.id}>
            <div className="flex items-center gap-2 shrink-0" data-testid={`pdf-phase-${phase.id}`}>
              <StatusIcon status={phase.status} />
              <div className="flex flex-col leading-tight">
                <span className={cn('text-sm font-medium', LABEL_COLOR[phase.status])}>
                  {phase.label}
                </span>
                {(phase.detail || timeLabel) && (
                  <span className="text-xs text-gray-500">
                    {[phase.detail, timeLabel].filter(Boolean).join(' · ')}
                  </span>
                )}
              </div>
            </div>
            {idx < phases.length - 1 && (
              <div className={cn('h-px w-8 mx-1 shrink-0', phase.status === 'done' ? 'bg-green-300' : 'bg-gray-300')} />
            )}
          </Fragment>
        );
      })}
      {totalLabel && (
        <span
          className="ml-4 pl-4 border-l border-gray-200 text-xs text-gray-500 shrink-0 whitespace-nowrap"
          data-testid="pdf-phase-stepper-total"
        >
          Total: {totalLabel}
        </span>
      )}
    </div>
  );
}
