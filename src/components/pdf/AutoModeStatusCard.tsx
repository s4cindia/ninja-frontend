/**
 * AutoModeStatusCard
 *
 * Live progress for a Comparison Study trial's "Auto Mode" run — the
 * backend loops analyze -> auto-approve -> apply -> re-audit on its own
 * until convergence or a limit is hit.
 *
 * Presentational only — the status query and stop mutation live in
 * PdfAuditResultsPage (via useAutoModeStatus/useStopAutoMode) so the page
 * can react to round/status transitions (refetching audit + AI suggestion
 * data) instead of this card polling in isolation.
 */

import { Loader2, StopCircle } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Progress } from '@/components/ui/Progress';
import { Alert } from '@/components/ui/Alert';
import { getErrorMessage } from '@/services/api';
import { AutoModeRoundHistory } from '@/components/pdf/AutoModeRoundHistory';
import { useLiveTick } from '@/hooks/useLiveTick';
import { formatDuration } from '@/utils/duration';
import type { AutoModeRound } from '@/hooks/useAutoMode';
import { isAutoModeResumePending } from '@/hooks/useAutoMode';
import type { ApplyProgressState } from '@/hooks/useApplyProgress';
import type { CurrentRoundPhase } from '@/utils/autoModeRoundPhase';
import type { AutoColorContrastMode, AutoModeStopReason } from '@/types/comparisonStudy.types';
import type { AutoModeStatusResponse } from '@/types/pdfAutoMode.types';

interface AutoModeStatusCardProps {
  status: AutoModeStatusResponse;
  onStop: () => void;
  isStopping: boolean;
  stopError?: unknown;
  stopSucceeded?: boolean;
  /** Round-by-round trend — fetched by the page (see useAutoModeRoundHistory), same "query lives in the page" split as `status`. */
  rounds: AutoModeRound[];
  /** Live progress for the current round's apply step, from useApplyProgress — same "query/connection lives in the page" split as the rest of this card's data. */
  applyProgress?: ApplyProgressState;
  /** Current round's sub-phase + start anchor, from deriveCurrentRoundPhase — same "derived by the page" split as the rest of this card's data. */
  currentPhase?: CurrentRoundPhase | null;
  /**
   * The card is shown for a batch item. An interrupted batch run is never
   * resumed automatically (the batch retries the item), so it gets the batch
   * wording even in the moment before the backend has cancelled the resume.
   */
  batchItem?: boolean;
}

/** An interrupted run the batch will retry instead of the automatic resume. */
export const BATCH_INTERRUPTED_TITLE = 'Interrupted — the batch will retry it.';

const STOP_REASON_CONFIG: Record<NonNullable<AutoModeStopReason>, { variant: 'success' | 'warning' | 'error'; title: string }> = {
  converged: { variant: 'success', title: 'Auto remediation complete — no more AI-actionable fixes remain.' },
  round_limit: { variant: 'warning', title: 'Stopped: reached the maximum number of rounds.' },
  budget_limit: { variant: 'warning', title: 'Stopped: reached the cost limit.' },
  stalled: { variant: 'warning', title: 'Stopped: no further progress was being made.' },
  manual_stop: { variant: 'error', title: 'Stopped by the operator.' },
  error: { variant: 'error', title: 'Stopped due to an error in the auto-remediation loop.' },
  // Rendered by its own branch below (resume pending); kept here so the map stays exhaustive.
  interrupted: { variant: 'warning', title: 'Interrupted by a server restart — resuming automatically.' },
  interrupted_too_often: {
    variant: 'warning',
    title: 'Stopped: the run was interrupted by server restarts too many times. Start it again when ready.',
  },
};

/** Plain words for the step a server restart interrupted (ninja-backend#962). */
const INTERRUPTED_STAGE_LABELS: Record<string, string> = {
  before_round: 'between rounds',
  ai_analysis: 'during AI analysis',
  before_apply: 'before applying fixes',
  apply_fixes: 'while applying fixes',
  after_save: 'after saving fixes',
  reaudit: 'during the re-audit',
};

function interruptedDetail(status: AutoModeStatusResponse): string | null {
  const stage = status.autoInterruptedStage ? INTERRUPTED_STAGE_LABELS[status.autoInterruptedStage] : undefined;
  const at = status.autoInterruptedAt ? new Date(status.autoInterruptedAt) : null;
  const time = at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString() : null;
  if (!stage && !time) return null;
  return `Interrupted${stage ? ` ${stage}` : ''}${time ? ` at ${time}` : ''}.`;
}

const CONTRAST_MODE_LABELS: Record<NonNullable<AutoColorContrastMode>, string> = {
  'guidance-only': 'guidance only',
  disabled: 'disabled',
  'apply-to-pdf': 'auto-apply',
};

// null is the trial's own stored override, not the fully resolved effective
// mode — the true behavior still depends on tenant config this component
// can't see, so "inherited" is the only accurate label for it.
function contrastModeLabel(mode: AutoColorContrastMode): string {
  return mode ? CONTRAST_MODE_LABELS[mode] : 'inherited';
}

// Spelled out as "On"/"Off" rather than reusing contrastModeLabel's
// inherited/mode vocabulary — these two are already the fully-resolved
// effective booleans (job override ?? tenant default), not a raw per-run
// mode column, so there's no separate "inherited" state left to distinguish.
function onOffLabel(value: boolean): string {
  return value ? 'On' : 'Off';
}

/**
 * The one line an operator needs to answer "what is this run actually
 * configured to do" without opening the Settings menu or guessing from
 * the round numbers -- real incident (2026-11-16): a stall with no
 * escalation was indistinguishable from "auto-escalate was never on for
 * this run" until this was visible anywhere on the page.
 */
function effectiveSettingsSummary(status: AutoModeStatusResponse): string {
  const escalatedSuffix = status.autoStallEscalated ? ' (escalated)' : '';
  return `Full Auto Mode: ${onOffLabel(status.fullAutoModeEffective)} · Auto-escalate on stall: ${onOffLabel(status.autoEscalateOnStallEffective)}${escalatedSuffix} · contrast: ${contrastModeLabel(status.autoColorContrastMode)}`;
}

export function AutoModeStatusCard({ status, onStop, isStopping, stopError, stopSucceeded, rounds, applyProgress, currentPhase, batchItem = false }: AutoModeStatusCardProps) {
  // Ticks every second only while there's a live phase anchor to display —
  // the 'stopped' branch below never reaches this, so no interval leaks
  // past the run's own lifetime.
  const now = useLiveTick(!!currentPhase);

  // Nothing to show before the first run ever starts — the header's Start
  // Auto Remediation button is the entry point, not this card.
  if (status.autoStatus === null) return null;

  // A server restart stopped the run at a safe point.
  //  - Batch item (batchItem, or the backend already cancelled the resume, so
  //    autoInterruptedAt is null): the batch retries the item itself; no
  //    resume, no polling, no cancel button.
  //  - Otherwise the backend resumes it on its own about 2 minutes later, and
  //    useAutoModeStatus keeps polling so this flips to the running card
  //    below without a refresh. Stop here cancels the pending resume (the
  //    backend records it as manual_stop).
  if (status.autoStatus === 'stopped' && status.autoStopReason === 'interrupted') {
    const detail = interruptedDetail(status);
    if (batchItem || !isAutoModeResumePending(status)) {
      return (
        <div className="mx-6 mt-4">
          <Alert variant="warning" title={BATCH_INTERRUPTED_TITLE}>
            {detail && <>{detail} </>}
            Progress so far: {status.autoRoundsCompleted} of {status.autoMaxRounds} rounds, ${status.autoCostSpentUsd.toFixed(2)} of ${status.autoCostLimitUsd.toFixed(2)} spent.
          </Alert>
          <AutoModeRoundHistory rounds={rounds} />
        </div>
      );
    }
    return (
      <div className="mx-6 mt-4">
        <Alert variant="warning" title={STOP_REASON_CONFIG.interrupted.title}>
          {detail && <>{detail} </>}
          Progress so far is kept: {status.autoRoundsCompleted} of {status.autoMaxRounds} rounds, ${status.autoCostSpentUsd.toFixed(2)} of ${status.autoCostLimitUsd.toFixed(2)} spent.
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={onStop} disabled={isStopping}>
              <StopCircle className="h-3.5 w-3.5 mr-1" />
              {isStopping ? 'Cancelling…' : 'Cancel automatic resume'}
            </Button>
          </div>
          {stopError != null && (
            <p className="text-xs text-red-600 mt-2">{getErrorMessage(stopError)}</p>
          )}
        </Alert>
        <AutoModeRoundHistory rounds={rounds} />
      </div>
    );
  }

  if (status.autoStatus === 'stopped') {
    const config = status.autoStopReason ? STOP_REASON_CONFIG[status.autoStopReason] : null;
    return (
      <div className="mx-6 mt-4">
        <Alert variant={config?.variant ?? 'info'} title={config?.title ?? 'Auto remediation stopped.'}>
          Ran {status.autoRoundsCompleted} of {status.autoMaxRounds} rounds, ${status.autoCostSpentUsd.toFixed(2)} of ${status.autoCostLimitUsd.toFixed(2)} spent.
          <br />
          {effectiveSettingsSummary(status)}
        </Alert>
        <AutoModeRoundHistory rounds={rounds} />
      </div>
    );
  }

  return (
    <Card className="mx-6 mt-4">
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
            <Loader2 className="h-4 w-4 animate-spin text-primary-600" />
            {/* autoRoundsCompleted only increments once a round's apply+re-audit
                both finish — showing it as "round X of N" during that window
                (which can run 10-15+ min on a large document) reads as frozen,
                even though the backend is actively working. "in progress"
                instead of the static "of N" phrasing makes clear a round is
                live; the static phrasing only applies once autoStatus leaves
                'running' (see the 'stopped' branch above). */}
            Auto remediation running — round {status.autoRoundsCompleted + 1} in progress
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={onStop}
            disabled={isStopping}
          >
            <StopCircle className="h-3.5 w-3.5 mr-1" />
            {isStopping ? 'Stopping…' : 'Stop'}
          </Button>
        </div>
        {currentPhase && (
          <p className="text-xs text-gray-600 mb-2">
            {currentPhase.label} · {formatDuration(Math.max(0, now - new Date(currentPhase.since).getTime()))}
          </p>
        )}
        <Progress value={status.autoRoundsCompleted} max={status.autoMaxRounds} size="sm" />
        <p className="text-xs text-gray-500 mt-2">
          ${status.autoCostSpentUsd.toFixed(2)} of ${status.autoCostLimitUsd.toFixed(2)} spent
        </p>
        <p className="text-xs text-gray-500 mt-1">
          {effectiveSettingsSummary(status)}
        </p>
        {applyProgress?.connected && applyProgress.total != null && (
          <p className="text-xs text-primary-700 mt-1">
            Applying fixes: {applyProgress.processed ?? 0}/{applyProgress.total} processed
            {applyProgress.applied != null && ` · ${applyProgress.applied} applied`}
            {!!applyProgress.failed && ` · ${applyProgress.failed} failed`}
          </p>
        )}
        {/* != null (not !== undefined) -- useMutation's own `error` field
            defaults to null, not undefined, before any attempt. A caller
            passing that raw field straight through (PdfBatchItemProgressDetail
            did, until it was caught live) would otherwise show this
            unconditionally on every active run. Both PdfAuditResultsPage and
            PdfBatchItemProgressDetail now also guard with `.isError ?` at
            their own call sites; this is the second line of defense. */}
        {stopError != null && (
          <p className="text-xs text-red-600 mt-2">{getErrorMessage(stopError)}</p>
        )}
        {stopSucceeded && (
          <p className="text-xs text-gray-500 mt-2">
            Stop requested — will take effect after the current round finishes.
          </p>
        )}
        <AutoModeRoundHistory rounds={rounds} />
      </CardContent>
    </Card>
  );
}
