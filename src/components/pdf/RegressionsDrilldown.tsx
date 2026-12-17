/**
 * RegressionsDrilldown (R02-F01)
 *
 * Makes the "N regressions" figure in PdfStatsCards' post-fix validation
 * line clickable instead of a dead end. Three data sources, in priority
 * order:
 *  1. The full comparison a manual reaudit (Re-run Audit button, or
 *     VerifyManualFixesCard's Upload Fixed PDF) already returns in its own
 *     response -- no backend change needed, PdfAuditResultsPage was just
 *     throwing it away. Only trusted while its own metrics still match the
 *     latest remediation-history event -- once they diverge, something
 *     else (another round, another manual action) has happened since and
 *     this snapshot is stale.
 *  2. regressionDetailsJson on that latest event, once the backend ships
 *     it (proposed shape, not live yet).
 *  3. The per-code tallies (regressionsByCode/trueRegressionsByCode/
 *     newlyRevealedByCode) already in remediation history, as a fallback
 *     when neither of the above is available.
 */
import { useMemo } from 'react';
import { XCircle, AlertTriangle } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogClose } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { IssueRow } from './ReauditComparison';
import { CodeBreakdownList } from './AutoModeRoundHistory';
import { flattenEvents } from '@/utils/pdfPhaseStepper';
import type { RemediationHistoryRun, ReauditComparisonResult, RegressionDetailItem } from '@/types/pdf-remediation.types';

function latestCompletedReaudit(runs: RemediationHistoryRun[]) {
  return flattenEvents(runs)
    .filter(e => e.action === 'reaudit' && e.status === 'completed')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .pop();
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
}

export function RegressionsDrilldown({ isOpen, onClose, remediationHistory, manualReauditDetail }: RegressionsDrilldownProps) {
  const latestEvent = useMemo(() => latestCompletedReaudit(remediationHistory), [remediationHistory]);

  // No latestEvent at all (history not yet loaded, or this job predates
  // history logging) isn't evidence of staleness -- only an actual
  // disagreement with a known later event is. Without this, a perfectly
  // fresh manual response would be discarded whenever history simply
  // hasn't caught up yet.
  const manualDetailIsFresh = !!manualReauditDetail && (!latestEvent
    || (manualReauditDetail.metrics.regressionCount === (latestEvent.regressionCount ?? 0)
      && manualReauditDetail.metrics.resolvedCount === (latestEvent.resolvedCount ?? 0)
      && manualReauditDetail.metrics.remainingCount === (latestEvent.remainingCount ?? 0)));

  const details = latestEvent?.regressionDetailsJson;
  const hasSplit = latestEvent?.trueRegressionsByCode != null || latestEvent?.newlyRevealedByCode != null;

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
              {hasSplit ? (
                <>
                  <CodeBreakdownList label="Newly found" byCode={latestEvent.newlyRevealedByCode} badgeVariant="default" />
                  <CodeBreakdownList label="Reappeared" byCode={latestEvent.trueRegressionsByCode} badgeVariant="warning" />
                </>
              ) : (
                <CodeBreakdownList label="Regressions" byCode={latestEvent.regressionsByCode} badgeVariant="warning" />
              )}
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
