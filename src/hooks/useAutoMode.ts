/**
 * Comparison Study "Auto Mode" — job-scoped hooks
 */

import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getErrorMessage } from '@/services/api';
import { pdfAutoModeService } from '@/services/pdfAutoMode.service';
import type { StartAutoModeOverrides } from '@/services/pdfAutoMode.service';
import { pdfRemediationService } from '@/services/pdf-remediation.service';
import { msBetween } from '@/utils/pdfPhaseStepper';
import type { RegressionDetails, RemediationHistoryRun, RemediationHistoryEvent } from '@/types/pdf-remediation.types';
import type { AutoModeStatusResponse, JobSettingsResponse, UpdateJobEpubSettingsBody, UpdateJobSettingsBody } from '@/types/pdfAutoMode.types';

export type { StartAutoModeOverrides };

const STATUS_KEY = (jobId: string) => ['pdf-auto-mode-status', jobId] as const;
const ROUND_HISTORY_KEY = (jobId: string) => ['auto-mode-round-history', jobId] as const;
const RAW_HISTORY_KEY = (jobId: string) => ['remediation-history-raw', jobId] as const;
const BUDGET_ESTIMATE_KEY = (jobId: string) => ['pdf-auto-mode-budget-estimate', jobId] as const;
const JOB_SETTINGS_KEY = (jobId: string) => ['pdf-job-settings', jobId] as const;

/**
 * Suggested cost limit for this job, to seed AutoModeStartControl's popover
 * instead of its hardcoded $2 default. Requires the job's own audit to
 * already be complete -- the caller must pass `enabled: false` until then
 * (e.g. gated on its own auditResult), since this page can mount and poll
 * while the audit is still running, and this query has no refetchInterval
 * of its own to pick up a completion that happens later. Not polled
 * otherwise -- a one-time fetch is enough once enabled.
 */
export function useBudgetEstimate(jobId: string | undefined, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: BUDGET_ESTIMATE_KEY(jobId ?? ''),
    queryFn: () => pdfAutoModeService.getBudgetEstimate(jobId!),
    enabled: !!jobId && (opts?.enabled ?? true),
  });
}

/**
 * Raw, unfiltered remediation history (every action/source, not just
 * auto_loop rounds) — unlike useAutoModeRoundHistory above, which
 * transforms+filters the same endpoint down to auto-mode rounds only. Used
 * by PdfPhaseStepper to find the most recent completed ai_analysis/
 * apply_fixes/reaudit events for phase durations. Always enabled (not
 * gated on Auto Mode).
 *
 * Polls every 5s while isRunning -- same cadence as useAutoModeRoundHistory.
 * Real bug, confirmed live: without this, the page's own manual refetch()
 * (triggered only once a WHOLE round completes, via autoModeProgressKey)
 * left this stale for a round's entire apply/reaudit tail -- the backend's
 * own ai_analysis event for that round had already completed, but nothing
 * refetched it, so PdfPhaseStepper showed no AI Analysis duration for the
 * whole rest of the round. Not polled when not running -- a manual
 * refetch() after a known state change is enough then.
 */
export function useRemediationHistory(jobId: string | undefined, opts?: { isRunning?: boolean }) {
  return useQuery({
    queryKey: RAW_HISTORY_KEY(jobId ?? ''),
    queryFn: (): Promise<RemediationHistoryRun[]> => pdfRemediationService.getRemediationHistory(jobId!),
    enabled: !!jobId,
    refetchInterval: opts?.isRunning ? 5000 : false,
  });
}

/**
 * Polls every 5s while autoStatus is 'running', and stops automatically
 * once the run concludes (or was never started) — same "don't poll once
 * there's nothing left to observe" principle as the remediation-cycle-lock
 * polling in PdfAuditResultsPage.
 *
 * Also polls while pendingFullAutoMode is true (ninja-backend#825): real bug
 * fix, confirmed live on staging — for a Full Auto Mode job, this query's
 * very first fetch (right after upload) almost always sees autoStatus still
 * null, since the server-side trigger hasn't fired yet. Without this,
 * refetchInterval's false disabled polling for good -- unlike the manual
 * "Start Auto Remediation" click (useStartAutoMode invalidates this query's
 * key on success, forcing one fresh fetch), nothing ever re-enables it for a
 * run that starts entirely server-side, so the page stayed frozen showing an
 * idle button for the run's whole 16+ minute duration. pendingFullAutoMode
 * keeps this ticking until the trigger actually fires (or never does).
 */
export function useAutoModeStatus(jobId: string | undefined) {
  return useQuery({
    queryKey: STATUS_KEY(jobId ?? ''),
    queryFn: () => pdfAutoModeService.getAutoModeStatus(jobId!),
    enabled: !!jobId,
    refetchInterval: (query) => autoModeStatusPollInterval(query.state.data),
  });
}

/** Poll cadence while a run interrupted by a server restart waits to be resumed. */
export const AUTO_MODE_RESUME_POLL_MS = 15000;

/**
 * True while a run interrupted by a server restart is waiting for the
 * backend's automatic resume. The status API reports such a run as stopped /
 * 'interrupted' WITH autoInterruptedAt (ninja-backend#962). A batch item's
 * run is never resumed automatically: the batch cancels the resume right
 * away and retries the item itself, and the API then reports stopped /
 * 'interrupted' with autoInterruptedAt null (ninja-backend#963), so this is
 * false for it.
 */
export function isAutoModeResumePending(data: AutoModeStatusResponse | undefined): boolean {
  return data?.autoStatus === 'stopped' && data.autoStopReason === 'interrupted' && !!data.autoInterruptedAt;
}

/**
 * How often useAutoModeStatus polls, from the latest status: every 5 s while
 * running (or a Full Auto Mode start is pending); every 15 s while an
 * interrupted run waits for its automatic resume (isAutoModeResumePending),
 * since the backend resumes it on its own (ninja-backend#962/#963) and an
 * open page must notice that without a refresh; otherwise not at all (this
 * includes a batch item's interrupted run: the batch retries it instead).
 */
export function autoModeStatusPollInterval(data: AutoModeStatusResponse | undefined): number | false {
  if (data?.autoStatus === 'running' || data?.pendingFullAutoMode) return 5000;
  if (isAutoModeResumePending(data)) return AUTO_MODE_RESUME_POLL_MS;
  return false;
}

/**
 * Start Auto Remediation's error text. A 409 AUTO_MODE_INTERRUPTED_RECENTLY
 * means a server restart interrupted the previous run moments ago and the
 * backend is about to resume it, so say that instead of a bare conflict.
 */
export function autoModeStartErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as
      | { error?: { code?: string; details?: { retryAfterSec?: number } } }
      | undefined;
    if (error.response?.status === 409 && body?.error?.code === 'AUTO_MODE_INTERRUPTED_RECENTLY') {
      const wait = body.error.details?.retryAfterSec;
      return 'The previous run was interrupted by a server restart and will resume automatically'
        + (typeof wait === 'number' && wait > 0 ? ` in about ${Math.ceil(wait)} s` : ' shortly')
        + '. There is no need to start it again.';
    }
  }
  return getErrorMessage(error);
}

export interface AutoModeRound {
  /**
   * 1-indexed position among this job's completed auto-loop rounds — NOT the
   * raw cycleNumber. cycleNumber is a job-wide monotonic counter shared with
   * any non-auto-mode remediation action and can have gaps (see
   * RemediationHistoryRun's own doc comment); RemediationHistoryCard already
   * labels its own "Run N" by array position for the same reason, so this
   * mirrors that convention instead of the plan's literal cycleNumber.
   */
  round: number;
  applied: number | null;
  failed: number | null;
  resolved: number | null;
  remaining: number | null;
  regressions: number | null;
  resolutionRate: number | null;
  completedAt: string | null;
  /** This round's own start — apply_fixes' startedAt, falling back to the reaudit's own startedAt when no apply_fixes event was logged. Optional so existing fixtures/callers that don't care about timing don't need to supply it. */
  startedAt?: string | null;
  /** msBetween(startedAt, completedAt) — undefined when either timestamp is missing. */
  durationMs?: number;
  /** Per-issue-code counts behind resolved/regressions -- see
   * RemediationHistoryEvent's own doc comment. Optional/nullable so
   * existing fixtures/callers that don't care about the breakdown don't
   * need to supply it, same convention as durationMs above; absent when
   * the reaudit event predates this field. */
  resolvedByCode?: Record<string, number> | null;
  regressionsByCode?: Record<string, number> | null;
  /**
   * Split of regressions/regressionsByCode above into issues that reappeared
   * from an earlier round of THIS run (trueRegressionCount/
   * trueRegressionsByCode) vs. new problems exposed once earlier fixes
   * landed (newlyRevealedCount/newlyRevealedByCode) -- see
   * RemediationHistoryEvent's own doc comment. Null/undefined on a round
   * recorded before this split existed; callers should treat that as "no
   * split data available" rather than guessing, same convention as
   * resolvedByCode/regressionsByCode above.
   */
  trueRegressionCount?: number | null;
  newlyRevealedCount?: number | null;
  trueRegressionsByCode?: Record<string, number> | null;
  newlyRevealedByCode?: Record<string, number> | null;
  /** This round's own page-level regression detail -- see RegressionDetails'
   * own doc comment. Only ever populated on the reaudit event that closed
   * this specific round, so (unlike regressionsByCode and friends above)
   * there is no multi-round sum to take here: RegressionsDrilldown shows
   * each round's own regressionDetailsJson under that round's own heading
   * instead of merging rounds together. Null/undefined on a round recorded
   * before the backend shipped this field, or whose own reaudit event
   * didn't carry it. */
  regressionDetailsJson?: RegressionDetails | null;
}

/**
 * Round-by-round trend for a Comparison Study Auto Mode run, derived from
 * the same GET /pdf/:jobId/remediation/history data RemediationHistoryCard
 * shows generically — filtered here to this job's auto_loop-sourced,
 * successfully-completed rounds only. A round with no *completed* auto_loop
 * reaudit event (no auto_loop reaudit at all, or one that failed) is
 * excluded entirely, not shown as a gap or a phantom dashes-only row.
 *
 * Pairing is NOT done by cycleNumber. Auto Mode's remediation-cycle lock is
 * held for a run's ENTIRE duration, not re-acquired per round (confirmed in
 * auto-remediation-loop.service.ts: cycleNumber is captured once before the
 * round while(true) loop and reused unchanged for every round within that
 * run) -- so one cycleNumber's events can contain several
 * ai_analysis/apply_fixes/reaudit triplets, one per round. Instead, this
 * flattens every auto_loop event across all runs, sorts chronologically by
 * startedAt, and walks the list: the most recent apply_fixes seen is paired
 * with the next COMPLETED reaudit to close out a round. A failed reaudit
 * closes nothing and produces no row.
 *
 * The history endpoint is job-wide, not scoped to "this Auto Mode
 * invocation" — if the operator starts a second run after a prior one
 * stopped, it still returns the earlier run's rounds too (under their own,
 * earlier cycleNumber). Since real time only moves forward, the current
 * run's own rounds are always the chronologically-last `completedRounds` of
 * them (autoRoundsCompleted from useAutoModeStatus), so trim to just those.
 */
export function useAutoModeRoundHistory(
  jobId: string | undefined,
  opts: { enabled: boolean; isRunning: boolean; completedRounds: number }
) {
  return useQuery({
    queryKey: ROUND_HISTORY_KEY(jobId ?? ''),
    queryFn: async (): Promise<AutoModeRound[]> => {
      const runs = await pdfRemediationService.getRemediationHistory(jobId!);

      const autoLoopEvents = runs
        .flatMap(run => run.events.filter(e => e.source === 'auto_loop'))
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

      const allRounds: Omit<AutoModeRound, 'round'>[] = [];
      let pendingApply: RemediationHistoryEvent | undefined;

      for (const event of autoLoopEvents) {
        if (event.action === 'apply_fixes') {
          pendingApply = event;
        } else if (event.action === 'reaudit' && event.status === 'completed') {
          const startedAt = pendingApply?.startedAt ?? event.startedAt;
          allRounds.push({
            applied: pendingApply?.appliedCount ?? null,
            failed: pendingApply?.failedCount ?? null,
            resolved: event.resolvedCount ?? null,
            remaining: event.remainingCount ?? null,
            regressions: event.regressionCount ?? null,
            resolutionRate: event.resolutionRate ?? null,
            completedAt: event.completedAt ?? null,
            startedAt: startedAt ?? null,
            durationMs: msBetween(startedAt, event.completedAt),
            resolvedByCode: event.resolvedByCode ?? null,
            regressionsByCode: event.regressionsByCode ?? null,
            trueRegressionCount: event.trueRegressionCount ?? null,
            newlyRevealedCount: event.newlyRevealedCount ?? null,
            trueRegressionsByCode: event.trueRegressionsByCode ?? null,
            newlyRevealedByCode: event.newlyRevealedByCode ?? null,
            regressionDetailsJson: event.regressionDetailsJson ?? null,
          });
          pendingApply = undefined;
        }
      }

      // array.slice(-0) returns the WHOLE array in JS, not an empty one —
      // guard the 0 case explicitly rather than relying on slice's own
      // negative-index behavior.
      const currentRunRounds = opts.completedRounds > 0 ? allRounds.slice(-opts.completedRounds) : [];
      // Renumber 1..N within the current run only, now that any prior run's
      // rounds have been trimmed off.
      return currentRunRounds.map((r, idx) => ({ ...r, round: idx + 1 }));
    },
    enabled: !!jobId && opts.enabled,
    // Mirrors useAutoModeStatus's own "poll only while running" cadence —
    // driven from the caller's live status rather than this query's own
    // data (round history has no autoStatus field to self-check against).
    // The caller additionally refetches this query directly on the
    // running -> terminal transition (see PdfAuditResultsPage's
    // autoModeProgressKey effect) so the final round isn't missed if it
    // lands between this interval's own ticks.
    refetchInterval: opts.isRunning ? 5000 : false,
  });
}

export function useStartAutoMode(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (overrides?: StartAutoModeOverrides) => pdfAutoModeService.startAutoMode(jobId!, overrides),
    onSuccess: () => {
      if (jobId) queryClient.invalidateQueries({ queryKey: STATUS_KEY(jobId) });
    },
  });
}

/**
 * This job's own fullAutoMode/autoEscalateOnStall overrides (ninja-backend
 * #826) -- gated on `opts.enabled` (default true) so JobSettingsMenu, which
 * renders unconditionally on every page load, can fetch this lazily only
 * once its popover actually opens rather than on every single job view.
 */
export function useJobSettings(jobId: string | undefined, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: JOB_SETTINGS_KEY(jobId ?? ''),
    queryFn: () => pdfAutoModeService.getJobSettings(jobId!),
    enabled: !!jobId && (opts?.enabled ?? true),
  });
}

export function useUpdateJobSettings(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updates: UpdateJobSettingsBody) => pdfAutoModeService.updateJobSettings(jobId!, updates),
    onSuccess: (updated) => {
      if (jobId) queryClient.setQueryData(JOB_SETTINGS_KEY(jobId), updated);
    },
  });
}

/** PATCH /settings/epub; merges the two EPUB fields into the cached job settings. */
export function useUpdateJobEpubSettings(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (updates: UpdateJobEpubSettingsBody) => pdfAutoModeService.updateJobEpubSettings(jobId!, updates),
    onSuccess: (updated) => {
      if (!jobId) return;
      queryClient.setQueryData<JobSettingsResponse>(JOB_SETTINGS_KEY(jobId), (prev) =>
        prev ? { ...prev, ...updated } : prev,
      );
    },
  });
}

export function useStopAutoMode(jobId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => pdfAutoModeService.stopAutoMode(jobId!),
    onSuccess: () => {
      // Cooperative stop — honored after the current round, not
      // immediately, so the status query keeps polling (autoStatus is
      // still 'running' right after this resolves) until it actually
      // reflects 'stopped'. Invalidating just forces one immediate re-check
      // rather than waiting for the next 5s tick.
      if (jobId) queryClient.invalidateQueries({ queryKey: STATUS_KEY(jobId) });
    },
  });
}
