/**
 * RegressionsDrilldown (R02-F01)
 *
 * Makes the "N regressions" figure in PdfStatsCards' post-fix validation
 * line clickable instead of a dead end. Three data sources, in priority
 * order:
 *  1. The full comparison a manual reaudit (Re-run Audit button, or
 *     VerifyManualFixesCard's Upload Fixed PDF) already returns in its own
 *     response -- no backend change needed, PdfAuditResultsPage was just
 *     throwing it away. Only trusted while nothing newer has completed
 *     since it was captured -- once a later reaudit (manual or Auto Mode)
 *     lands, this snapshot is stale even if its aggregate counts happen to
 *     coincide with the newer one's.
 *  2. regressionDetailsJson on the latest event, once the backend ships it
 *     (proposed shape, not live yet) -- only when there's at most one round
 *     in scope (see rounds below), since a single event can't represent a
 *     multi-round aggregate.
 *  3. The per-code tallies (regressionsByCode/trueRegressionsByCode/
 *     newlyRevealedByCode), as a fallback when neither of the above is
 *     available -- aggregated across every one of the current run's Auto
 *     Mode rounds when there are any, matching the scope PdfStatsCards
 *     itself sums into the displayed count (otherwise this would silently
 *     show only the latest round's regressions under a count that includes
 *     every round's).
 */
import { useMemo } from 'react';
import { XCircle, AlertTriangle } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogClose } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { IssueRow } from './ReauditComparison';
import { CodeBreakdownList } from './AutoModeRoundHistory';
import { flattenEvents } from '@/utils/pdfPhaseStepper';
import type { AutoModeRound } from '@/hooks/useAutoMode';
import type { RemediationHistoryRun, ReauditComparisonResult, RegressionDetailItem } from '@/types/pdf-remediation.types';

function latestCompletedReaudit(runs: RemediationHistoryRun[]) {
  return flattenEvents(runs)
    .filter(e => e.action === 'reaudit' && e.status === 'completed')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .pop();
}

function mergeByCode(records: (Record<string, number> | null | undefined)[]): Record<string, number> | null {
  const merged: Record<string, number> = {};
  let any = false;
  for (const record of records) {
    if (!record) continue;
    any = true;
    for (const [code, count] of Object.entries(record)) {
      merged[code] = (merged[code] ?? 0) + count;
    }
  }
  return any ? merged : null;
}

function DetailItemRow({ item }: { item: RegressionDetailItem }) {
  const isNew = item.kind === 'newly_revealed';
  const Icon = isNew ? XCircle : AlertTriangle;
  return (
    <div className={`flex items-start gap-3 p-3 rounded-lg border bg-white ${isNew ? 'border-red-200' : 'border-amber-200'}`}>
      <Icon className={`h-5 w-5 mt-0.5 flex-shrink-0 ${isNew ? 'text-red-600' : 'text-amber-600'}`} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="font-medium">{item.code}</span>
          <Badge variant={isNew ? 'error' : 'warning'} size="sm">{isNew ? 'New' : 'Reappeared'}</Badge>
          {item.matterhornCheckpoint && <span className="text-xs text-gray-500">{item.matterhornCheckpoint}</span>}
        </div>
        <p className="text-sm text-gray-600">{item.message}</p>
        {item.page != null && <p className="text-xs text-gray-500 mt-1">Page {item.page}</p>}
        {item.before && (
          <p className="text-xs text-gray-400 mt-1">
            Previously: {item.before.message}
            {item.before.page != null ? ` (page ${item.before.page})` : ''}
          </p>
        )}
      </div>
    </div>
  );
}

export interface RegressionsDrilldownProps {
  isOpen: boolean;
  onClose: () => void;
  /** Raw, unfiltered remediation history -- same data PdfPhaseStepper reads (useRemediationHistory, not the Auto-Mode-only useAutoModeRoundHistory), so a manual (non-Auto-Mode) reaudit is covered too. */
  remediationHistory: RemediationHistoryRun[];
  /** See this file's own doc comment, priority #1. */
  manualReauditDetail: ReauditComparisonResult | null;
  /** When manualReauditDetail was captured (ISO timestamp), used to tell a
   * still-current snapshot apart from a stale one -- see manualDetailIsFresh
   * below. Required whenever manualReauditDetail is non-null. */
  manualReauditDetailCapturedAt?: string | null;
  /** The current run's Auto Mode rounds, same prop/scope PdfStatsCards sums
   * into the displayed count (empty for a manual-only job). See this file's
   * own doc comment, priority #3. */
  rounds?: AutoModeRound[];
}

export function RegressionsDrilldown({
  isOpen,
  onClose,
  remediationHistory,
  manualReauditDetail,
  manualReauditDetailCapturedAt,
  rounds = [],
}: RegressionsDrilldownProps) {
  const latestEvent = useMemo(() => latestCompletedReaudit(remediationHistory), [remediationHistory]);

  // No latestEvent at all (history not yet loaded, or this job predates
  // history logging) isn't evidence of staleness -- only a reaudit that
  // completed AFTER this snapshot was captured is. Comparing timestamps
  // (rather than aggregate counts) catches the case where a later round
  // happens to produce the same resolved/remaining/regression totals but
  // different actual issues -- equal totals don't mean the same issues.
  const manualDetailIsFresh = !!manualReauditDetail && (!latestEvent?.completedAt
    || !manualReauditDetailCapturedAt
    || manualReauditDetailCapturedAt.localeCompare(latestEvent.completedAt) >= 0);

  // A single event's regressionDetailsJson can only represent one round --
  // once there's more than one round in scope, fall through to the
  // aggregated tallies below instead of showing just the latest round's
  // itemized detail under a count that covers every round.
  const details = rounds.length <= 1 ? latestEvent?.regressionDetailsJson : undefined;

  // A round recorded before the newly-found/reappeared split existed only
  // ever has the flat regressionsByCode (see AutoModeRound's own doc
  // comment) -- mixing it into trueRegressionsByCode/newlyRevealedByCode
  // alongside split-aware rounds would misrepresent it as one or the
  // other, so it's aggregated separately into its own flat bucket instead
  // and rendered as its own group below rather than being dropped.
  const aggregatedByCode = rounds.length > 0
    ? {
        regressionsByCode: mergeByCode(
          rounds.filter(r => r.trueRegressionCount == null || r.newlyRevealedCount == null).map(r => r.regressionsByCode)
        ),
        trueRegressionsByCode: mergeByCode(
          rounds.filter(r => r.trueRegressionCount != null && r.newlyRevealedCount != null).map(r => r.trueRegressionsByCode)
        ),
        newlyRevealedByCode: mergeByCode(
          rounds.filter(r => r.trueRegressionCount != null && r.newlyRevealedCount != null).map(r => r.newlyRevealedByCode)
        ),
      }
    : // A single event's own regressionsByCode is its FULL tally, with the
      // split fields (when present) breaking that same tally down further
      // -- unlike the per-round aggregation above, they're not disjoint
      // here, so showing both would double-count every regression.
      (latestEvent?.trueRegressionCount != null && latestEvent?.newlyRevealedCount != null)
      ? {
          regressionsByCode: null,
          trueRegressionsByCode: latestEvent.trueRegressionsByCode ?? null,
          newlyRevealedByCode: latestEvent.newlyRevealedByCode ?? null,
        }
      : {
          regressionsByCode: latestEvent?.regressionsByCode ?? null,
          trueRegressionsByCode: null,
          newlyRevealedByCode: null,
        };
  const hasSplit = aggregatedByCode.trueRegressionsByCode != null || aggregatedByCode.newlyRevealedByCode != null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogClose />
        <DialogHeader>
          <DialogTitle>Regressions</DialogTitle>
          <DialogDescription>
            Issues that were fixed in an earlier round but reappeared in a later re-audit.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto pr-1 space-y-2">
          {manualDetailIsFresh && (manualReauditDetail!.comparison.regressions?.length ?? 0) > 0 ? (
            manualReauditDetail!.comparison.regressions.map((issue, i) => (
              <IssueRow key={i} issue={issue} status="regression" />
            ))
          ) : details && details.regressions.length > 0 ? (
            <>
              {details.regressions.map((item, i) => (
                <DetailItemRow key={i} item={item} />
              ))}
              {details.truncated && (
                <p className="text-xs text-gray-400 text-center pt-1">
                  Showing {details.regressions.length} of {details.totalRegressions} regressions.
                </p>
              )}
            </>
          ) : latestEvent ? (
            <div className="space-y-2">
              <p className="text-xs text-gray-500">
                Page-level detail isn't available for this run — showing issue-code counts only.
              </p>
              {hasSplit && (
                <>
                  <CodeBreakdownList label="Newly found" byCode={aggregatedByCode.newlyRevealedByCode} badgeVariant="default" />
                  <CodeBreakdownList label="Reappeared" byCode={aggregatedByCode.trueRegressionsByCode} badgeVariant="warning" />
                </>
              )}
              {/* Unconditional: CodeBreakdownList renders nothing for a null/empty byCode, and this is where a round with no split data of its own still shows up when other rounds in scope do have one. */}
              <CodeBreakdownList
                label={hasSplit ? 'Other regressions' : 'Regressions'}
                byCode={aggregatedByCode.regressionsByCode}
                badgeVariant="warning"
              />
            </div>
          ) : (
            <p className="text-sm text-gray-400 text-center py-8">No regression detail is available for this job.</p>
          )}
        </div>

        <div className="flex justify-end pt-3 border-t">
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
