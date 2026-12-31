/**
 * AutoModeRoundHistory
 *
 * Round-by-round trend for a Comparison Study Auto Mode run — a table or
 * sparkline-chart view of applied/resolved/remaining/regressions per round,
 * reading the same GET /pdf/:jobId/remediation/history data
 * RemediationHistoryCard shows generically (see useAutoModeRoundHistory for
 * the auto_loop filtering). Both views read the same `rounds` prop —
 * toggling never refetches.
 */

import { Fragment, useId, useState } from 'react';
import { Table2, LineChart, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/utils/cn';
import { Badge } from '@/components/ui/Badge';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { formatDuration } from '@/utils/duration';
import { summarizeRound, roundHasRegressionSplit } from '@/utils/autoModeRoundSummary';
import { buildSparklinePath } from './autoModeSparkline';
import type { AutoModeRound } from '@/hooks/useAutoMode';

interface AutoModeRoundHistoryProps {
  rounds: AutoModeRound[];
}

type ViewMode = 'table' | 'chart';

const STORAGE_KEY = 'ninja:auto-mode-round-view';

function readStoredView(): ViewMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'chart' ? 'chart' : 'table';
  } catch {
    return 'table';
  }
}

function writeStoredView(view: ViewMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, view);
  } catch {
    /* quota */
  }
}

function TrendArrow({ current, previous }: { current: number | null; previous: number | null | undefined }) {
  if (current == null || previous == null) return null;
  if (current < previous) return <span className="text-green-600" aria-label="decreased from previous round">↓</span>;
  if (current > previous) return <span className="text-red-600" aria-label="increased from previous round">↑</span>;
  // gray-600, not gray-400 -- gray-400 on white is ~2.5:1, well under the
  // 4.5:1 WCAG AA minimum for text (D-21).
  return <span className="text-gray-600" aria-label="unchanged from previous round">→</span>;
}

const ROUND_TABLE_COLUMN_COUNT = 6;

/** Sorted, most-frequent-first -- "CODE ×N" entries, for the expanded
 * round's resolved/regressions breakdown. Returns null when there's
 * nothing to show (absent, or an empty map). */
function formatCodeBreakdown(byCode: Record<string, number> | null | undefined): Array<{ code: string; count: number }> | null {
  if (!byCode) return null;
  const entries = Object.entries(byCode).map(([code, count]) => ({ code, count }));
  if (entries.length === 0) return null;
  return entries.sort((a, b) => b.count - a.count);
}

/** Exported for reuse by RegressionsDrilldown (R02-F01), which falls back
 * to these same per-code tallies when page-level regression detail isn't
 * available for a run. */
export function CodeBreakdownList({ label, byCode, badgeVariant }: { label: string; byCode: Record<string, number> | null | undefined; badgeVariant: 'default' | 'warning' }) {
  const entries = formatCodeBreakdown(byCode);
  if (!entries) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <span className="text-gray-500">{label}:</span>
      {entries.map(({ code, count }) => (
        <Badge key={code} variant={badgeVariant} size="sm">{code} ×{count}</Badge>
      ))}
    </div>
  );
}

/**
 * Regressions cell -- true regressions (warning badge, same meaning as the
 * old combined count) plus, only when this round has split data, a plain-
 * text "(+N newly found)" suffix for newlyRevealedCount. Inline rather than
 * a new table column, both to stay readable on narrow screens and because
 * an older round with no split data must keep rendering exactly as before.
 */
function RegressionsCell({ round }: { round: AutoModeRound }) {
  if (!roundHasRegressionSplit(round)) {
    return round.regressions ? (
      <Badge variant="warning" size="sm">{round.regressions}</Badge>
    ) : (
      // gray-600, not gray-400 -- see TrendArrow's own note (D-21).
      <span className="text-gray-600">—</span>
    );
  }

  const trueRegressions = round.trueRegressionCount ?? 0;
  const newlyRevealed = round.newlyRevealedCount ?? 0;

  return (
    <span className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
      {trueRegressions > 0 ? (
        <Badge variant="warning" size="sm">{trueRegressions}</Badge>
      ) : (
        <span className="text-gray-600">0</span>
      )}
      {newlyRevealed > 0 && (
        <span className="text-gray-500">(+{newlyRevealed} newly found)</span>
      )}
    </span>
  );
}

function RoundTable({ rounds }: { rounds: AutoModeRound[] }) {
  // Collapsed by default -- an expanded round only adds a row when toggled,
  // so existing row-count assertions elsewhere stay valid without this ever
  // auto-expanding on its own.
  const [expandedRounds, setExpandedRounds] = useState<Set<number>>(() => new Set());

  const toggleRound = (round: number) => {
    setExpandedRounds(prev => {
      const next = new Set(prev);
      if (next.has(round)) next.delete(round);
      else next.add(round);
      return next;
    });
  };

  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="text-left text-gray-500">
          <th className="font-normal pb-1">Round</th>
          <th className="font-normal pb-1 text-right">Applied</th>
          <th className="font-normal pb-1 text-right">
            <InfoTooltip content="Issues the re-audit independently confirmed are now actually fixed -- not just that a fix was attempted.">
              <span>Resolved</span>
            </InfoTooltip>
          </th>
          <th className="font-normal pb-1 text-right">Remaining</th>
          <th className="font-normal pb-1 text-right">
            <InfoTooltip content="Issues that were fixed in an earlier round but reappeared in this round's re-audit.">
              <span>Regressions</span>
            </InfoTooltip>
          </th>
          <th className="font-normal pb-1 text-right">Duration</th>
        </tr>
      </thead>
      <tbody className="font-mono text-gray-700">
        {rounds.map((r, idx) => {
          const isExpanded = expandedRounds.has(r.round);
          const detailId = `auto-mode-round-${r.round}-explain`;
          return (
            <Fragment key={r.round}>
              <tr className="border-t border-gray-100">
                <td className="py-1">
                  <button
                    type="button"
                    onClick={() => toggleRound(r.round)}
                    aria-expanded={isExpanded}
                    aria-controls={detailId}
                    className="inline-flex items-center gap-1 text-gray-700 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500"
                  >
                    {isExpanded ? <ChevronDown className="h-3 w-3 text-gray-400" /> : <ChevronRight className="h-3 w-3 text-gray-400" />}
                    {r.round}
                  </button>
                </td>
                <td className="py-1 text-right">{r.applied ?? '—'}</td>
                <td className="py-1 text-right">{r.resolved ?? '—'}</td>
                <td className="py-1 text-right">
                  <span className="inline-flex items-center gap-1">
                    {r.remaining ?? '—'}
                    <TrendArrow current={r.remaining} previous={rounds[idx - 1]?.remaining} />
                  </span>
                </td>
                <td className="py-1 text-right">
                  <RegressionsCell round={r} />
                </td>
                <td className="py-1 text-right">{r.durationMs != null ? formatDuration(r.durationMs) : '—'}</td>
              </tr>
              {isExpanded && (
                <tr className="border-t border-gray-50 bg-gray-50">
                  <td id={detailId} colSpan={ROUND_TABLE_COLUMN_COUNT} className="py-2 px-2 font-sans text-gray-600">
                    <p>{summarizeRound(r, rounds[idx - 1] ?? null)}</p>
                    <CodeBreakdownList label="Resolved" byCode={r.resolvedByCode} badgeVariant="default" />
                    {roundHasRegressionSplit(r) ? (
                      <>
                        <CodeBreakdownList label="Newly found" byCode={r.newlyRevealedByCode} badgeVariant="default" />
                        <CodeBreakdownList label="Reappeared" byCode={r.trueRegressionsByCode} badgeVariant="warning" />
                      </>
                    ) : (
                      <CodeBreakdownList label="Regressions" byCode={r.regressionsByCode} badgeVariant="warning" />
                    )}
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function chartSummary(rounds: AutoModeRound[]): string {
  return rounds
    .map(r => {
      const remaining = r.remaining == null ? 'remaining unavailable' : `${r.remaining} remaining`;
      const regressions = r.regressions ? `, ${r.regressions} regression${r.regressions === 1 ? '' : 's'}` : '';
      return `Round ${r.round}: ${remaining}${regressions}`;
    })
    .join('; ');
}

function RoundChart({ rounds }: { rounds: AutoModeRound[] }) {
  const width = 240;
  const height = 60;
  const { points, regressionDots, unavailableMarkers } = buildSparklinePath(rounds, width, height);
  const descId = useId();

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-16 text-primary-600"
        role="img"
        aria-label="Remaining issues per round"
        aria-describedby={descId}
      >
        <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} />
        {regressionDots.map((dot, idx) => (
          <circle key={`regression-${idx}`} cx={dot.x} cy={dot.y} r={2.5} className="fill-amber-500" />
        ))}
        {unavailableMarkers.map((dot, idx) => (
          <circle key={`unavailable-${idx}`} cx={dot.x} cy={height / 2} r={2} className="fill-gray-300" />
        ))}
      </svg>
      {/* The SVG conveys the trend visually only — this exposes the same
          per-round data (RoundTable, unmounted in this view, already shows
          it visually) to assistive tech via the svg's aria-describedby. */}
      <p id={descId} className="sr-only">{chartSummary(rounds)}</p>
      <div className="flex justify-between text-[10px] text-gray-400 mt-0.5" aria-hidden="true">
        {rounds.map(r => <span key={r.round}>{r.round}</span>)}
      </div>
    </div>
  );
}

export function AutoModeRoundHistory({ rounds }: AutoModeRoundHistoryProps) {
  const [view, setView] = useState<ViewMode>(readStoredView);

  // Nothing to show until at least one round has actually finished — avoids
  // an empty table/chart cluttering the card during round 1.
  if (rounds.length === 0) return null;

  const selectView = (next: ViewMode) => {
    setView(next);
    writeStoredView(next);
  };

  return (
    <div className="mt-3 pt-3 border-t border-gray-100">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-gray-500">Round-by-round</span>
        <div className="inline-flex rounded-md border border-gray-200 overflow-hidden" role="group" aria-label="Round history view">
          <button
            type="button"
            onClick={() => selectView('table')}
            className={cn('px-2 py-1', view === 'table' ? 'bg-gray-100 text-gray-900' : 'text-gray-400 hover:text-gray-600')}
            aria-pressed={view === 'table'}
            aria-label="Table view"
            title="Table view"
          >
            <Table2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => selectView('chart')}
            className={cn('px-2 py-1 border-l border-gray-200', view === 'chart' ? 'bg-gray-100 text-gray-900' : 'text-gray-400 hover:text-gray-600')}
            aria-pressed={view === 'chart'}
            aria-label="Chart view"
            title="Chart view"
          >
            <LineChart className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {view === 'table' ? <RoundTable rounds={rounds} /> : <RoundChart rounds={rounds} />}
    </div>
  );
}
