import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { RegressionsDrilldown } from './RegressionsDrilldown';
import type { RemediationHistoryRun, ReauditComparisonResult, Issue } from '@/types/pdf-remediation.types';
import type { AutoModeRound } from '@/hooks/useAutoMode';

function autoModeRound(overrides: Partial<AutoModeRound> & { round: number }): AutoModeRound {
  return {
    applied: null,
    failed: null,
    resolved: null,
    remaining: null,
    regressions: null,
    resolutionRate: null,
    completedAt: null,
    ...overrides,
  };
}

function issue(overrides: Partial<Issue> & { code: string }): Issue {
  return {
    severity: 'moderate',
    message: 'Generic issue',
    ...overrides,
  };
}

function reauditEvent(overrides: Partial<RemediationHistoryRun['events'][number]>): RemediationHistoryRun {
  return {
    cycleNumber: 1,
    events: [{
      action: 'reaudit',
      source: 'reaudit_current_file',
      status: 'completed',
      resolvedCount: 50,
      remainingCount: 756,
      regressionCount: 20,
      resolutionRate: 6.44,
      startedAt: '2026-08-26T00:00:00.000Z',
      completedAt: '2026-08-26T00:05:00.000Z',
      ...overrides,
    }],
  };
}

function manualDetail(overrides: Partial<ReauditComparisonResult['metrics']>, regressions: Issue[]): ReauditComparisonResult {
  return {
    success: true,
    jobId: 'job-1',
    originalAuditId: 'audit-1',
    reauditId: 'audit-2',
    fileName: 'file.pdf',
    comparison: { resolved: [], remaining: [], regressions },
    metrics: {
      totalOriginal: 100,
      totalNew: 80,
      resolvedCount: 50,
      remainingCount: 756,
      regressionCount: 20,
      resolutionRate: 6.44,
      criticalResolved: 0,
      criticalRemaining: 0,
      severityBreakdown: {
        critical: { resolved: 0, remaining: 0 },
        serious: { resolved: 0, remaining: 0 },
        moderate: { resolved: 0, remaining: 0 },
        minor: { resolved: 0, remaining: 0 },
      },
      ...overrides,
    },
  };
}

function renderDrilldown(opts: {
  remediationHistory?: RemediationHistoryRun[];
  manualReauditDetail?: ReauditComparisonResult | null;
  manualReauditDetailCapturedAt?: string | null;
  rounds?: AutoModeRound[];
  isOpen?: boolean;
}) {
  return render(
    <RegressionsDrilldown
      isOpen={opts.isOpen ?? true}
      onClose={vi.fn()}
      remediationHistory={opts.remediationHistory ?? []}
      manualReauditDetail={opts.manualReauditDetail ?? null}
      manualReauditDetailCapturedAt={opts.manualReauditDetailCapturedAt ?? null}
      rounds={opts.rounds ?? []}
    />
  );
}

describe('RegressionsDrilldown', () => {
  it('renders nothing while closed', () => {
    renderDrilldown({ isOpen: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows an empty state when there is no history and no manual detail', () => {
    renderDrilldown({});
    expect(screen.getByText('No regression detail is available for this job.')).toBeInTheDocument();
  });

  describe('priority 1: a fresh manual reaudit response', () => {
    it('renders the full issue list (code, severity, message, page) when captured at or after the latest history event', () => {
      const history = [reauditEvent({})]; // completedAt: 2026-08-26T00:05:00.000Z
      const detail = manualDetail(
        { regressionCount: 20, resolvedCount: 50, remainingCount: 756 },
        [issue({ code: 'PDF-ALT-001', severity: 'serious', message: 'Alt text missing again', page: 4, location: 'page 4' })],
      );

      renderDrilldown({
        remediationHistory: history,
        manualReauditDetail: detail,
        manualReauditDetailCapturedAt: '2026-08-26T00:05:00.000Z',
      });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('PDF-ALT-001')).toBeInTheDocument();
      expect(within(dialog).getByText('Alt text missing again')).toBeInTheDocument();
      expect(within(dialog).getByText('Page 4')).toBeInTheDocument();
    });

    it('trusts the manual detail even with no history event at all yet (absence is not evidence of staleness)', () => {
      const detail = manualDetail(
        { regressionCount: 1, resolvedCount: 5, remainingCount: 2 },
        [issue({ code: 'PDF-NEW-001', message: 'Brand new job, no history logged yet' })],
      );

      renderDrilldown({ remediationHistory: [], manualReauditDetail: detail });

      expect(screen.getByText('PDF-NEW-001')).toBeInTheDocument();
      expect(screen.getByText('Brand new job, no history logged yet')).toBeInTheDocument();
    });

    it('falls back to the byCode tallies once the manual snapshot is stale (captured before the latest event completed), even when its aggregate counts happen to match', () => {
      const history = [reauditEvent({ regressionCount: 20, regressionsByCode: { 'PDF-ALT-001': 20 } })]; // completedAt: 2026-08-26T00:05:00.000Z
      // Same aggregate counts as the latest event -- equal totals alone must not be read as "fresh":
      // a later round could produce the same totals from entirely different issues.
      const detail = manualDetail(
        { regressionCount: 20, resolvedCount: 50, remainingCount: 756 },
        [issue({ code: 'PDF-STALE-001' })],
      );

      renderDrilldown({
        remediationHistory: history,
        manualReauditDetail: detail,
        manualReauditDetailCapturedAt: '2026-08-25T00:00:00.000Z', // captured before the latest event completed
      });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText('PDF-STALE-001')).not.toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-001 ×20')).toBeInTheDocument();
    });
  });

  describe('priority 2: regressionDetailsJson (proposed backend shape, not shipped yet)', () => {
    it('renders itemized rows with kind, checkpoint, page and before/after', () => {
      const history = [reauditEvent({
        regressionDetailsJson: {
          regressions: [
            {
              code: 'PDF-ALT-002',
              matterhornCheckpoint: '13-004',
              page: 7,
              message: 'Figure now missing alt text',
              kind: 'newly_revealed',
              before: null,
            },
            {
              code: 'PDF-HEAD-001',
              matterhornCheckpoint: '09-001',
              page: 2,
              message: 'Heading level skipped again',
              kind: 'true_regression',
              before: { message: 'Heading level skipped', page: 2 },
            },
          ],
          totalRegressions: 2,
          truncated: false,
        },
      })];

      renderDrilldown({ remediationHistory: history });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('PDF-ALT-002')).toBeInTheDocument();
      expect(within(dialog).getByText('New')).toBeInTheDocument();
      expect(within(dialog).getByText('13-004')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-HEAD-001')).toBeInTheDocument();
      expect(within(dialog).getByText('Reappeared')).toBeInTheDocument();
      expect(within(dialog).getByText(/Previously: Heading level skipped \(page 2\)/)).toBeInTheDocument();
    });

    it('shows a truncation note when the backend capped the list', () => {
      const history = [reauditEvent({
        regressionDetailsJson: {
          regressions: [
            { code: 'PDF-ALT-002', message: 'm', kind: 'newly_revealed' },
          ],
          totalRegressions: 50,
          truncated: true,
        },
      })];

      renderDrilldown({ remediationHistory: history });
      expect(screen.getByText('Showing 1 of 50 regressions.')).toBeInTheDocument();
    });
  });

  describe('priority 3: per-code tallies (fallback when neither richer source is available)', () => {
    it('shows the newly-found/reappeared split when the latest event has one', () => {
      const history = [reauditEvent({
        trueRegressionCount: 3,
        newlyRevealedCount: 2,
        trueRegressionsByCode: { 'PDF-ALT-001': 3 },
        newlyRevealedByCode: { 'PDF-HEAD-001': 2 },
      })];

      renderDrilldown({ remediationHistory: history });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/page-level detail isn't available/i)).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-001 ×3')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-HEAD-001 ×2')).toBeInTheDocument();
    });

    it('falls back to the flat regressionsByCode when there is no split', () => {
      const history = [reauditEvent({ regressionsByCode: { 'PDF-ALT-001': 20 } })];

      renderDrilldown({ remediationHistory: history });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('PDF-ALT-001 ×20')).toBeInTheDocument();
    });

    it('does not also show the combined flat tally alongside the split for a single event, since the flat tally there is the split\'s own total, not a disjoint remainder', () => {
      // A single manual-reaudit event's own regressionsByCode is its FULL
      // tally; trueRegressionsByCode/newlyRevealedByCode just break that
      // same total down further -- showing both would double it.
      const history = [reauditEvent({
        regressionsByCode: { 'PDF-ALT-001': 3, 'PDF-HEAD-001': 2 },
        trueRegressionCount: 3,
        newlyRevealedCount: 2,
        trueRegressionsByCode: { 'PDF-ALT-001': 3 },
        newlyRevealedByCode: { 'PDF-HEAD-001': 2 },
      })];

      renderDrilldown({ remediationHistory: history });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText('Other regressions:')).not.toBeInTheDocument();
      expect(within(dialog).getAllByText('PDF-ALT-001 ×3')).toHaveLength(1);
      expect(within(dialog).getAllByText('PDF-HEAD-001 ×2')).toHaveLength(1);
    });

  });

  describe('multi-round Auto Mode runs: grouped by round (more than one round in scope)', () => {
    it('shows each round\'s own per-code fallback under its own "Round N:" heading, not merged with another round\'s', () => {
      // Two rounds of the current Auto Mode run, neither with its own
      // regressionDetailsJson -- each still has to show up under its own
      // round, matching the scope PdfStatsCards sums into the displayed
      // count (not just the latest round).
      const history = [reauditEvent({ regressionsByCode: { 'PDF-HEAD-001': 2 } })];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: { 'PDF-ALT-001': 5 } }),
        autoModeRound({ round: 2, regressionsByCode: { 'PDF-HEAD-001': 2 } }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Round 1:')).toBeInTheDocument();
      expect(within(dialog).getByText('Round 2:')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-001 ×5')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-HEAD-001 ×2')).toBeInTheDocument();
    });

    it('shows the same code separately per round instead of merging it into one summed count across rounds', () => {
      const history = [reauditEvent({ regressionsByCode: { 'PDF-ALT-001': 3 } })];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: { 'PDF-ALT-001': 5 } }),
        autoModeRound({ round: 2, regressionsByCode: { 'PDF-ALT-001': 3 } }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getAllByText('PDF-ALT-001 ×5')).toHaveLength(1);
      expect(within(dialog).getAllByText('PDF-ALT-001 ×3')).toHaveLength(1);
      expect(within(dialog).queryByText('PDF-ALT-001 ×8')).not.toBeInTheDocument();
    });

    it('keeps an older round\'s unsplit regressionsByCode visible alongside a newer round\'s split tallies, instead of dropping it', () => {
      // Round 1 predates the newly-found/reappeared split (only
      // regressionsByCode, no trueRegressionCount/newlyRevealedCount);
      // round 2 has the split. PdfStatsCards' displayed count includes
      // both rounds, so round 1's regressions must still show up somewhere.
      const history = [reauditEvent({
        trueRegressionCount: 2,
        newlyRevealedCount: 1,
        trueRegressionsByCode: { 'PDF-HEAD-001': 2 },
        newlyRevealedByCode: { 'PDF-TABLE-001': 1 },
      })];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: { 'PDF-OLD-001': 4 } }),
        autoModeRound({
          round: 2,
          trueRegressionCount: 2,
          newlyRevealedCount: 1,
          trueRegressionsByCode: { 'PDF-HEAD-001': 2 },
          newlyRevealedByCode: { 'PDF-TABLE-001': 1 },
        }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('PDF-HEAD-001 ×2')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-TABLE-001 ×1')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-OLD-001 ×4')).toBeInTheDocument();
    });

    it('shows a round\'s own itemized regressionDetailsJson under its heading, alongside a sibling round\'s per-code fallback under its own', () => {
      const history = [reauditEvent({})];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: { 'PDF-OLD-001': 4 } }),
        autoModeRound({
          round: 2,
          regressionDetailsJson: {
            regressions: [
              { code: 'PDF-ALT-002', matterhornCheckpoint: '13-004', page: 7, message: 'Figure now missing alt text', kind: 'newly_revealed' },
            ],
            totalRegressions: 1,
            truncated: false,
          },
        }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Round 1:')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-OLD-001 ×4')).toBeInTheDocument();
      expect(within(dialog).getByText('Round 2:')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-002')).toBeInTheDocument();
      expect(within(dialog).getByText('Figure now missing alt text')).toBeInTheDocument();
      expect(within(dialog).getByText('13-004')).toBeInTheDocument();
    });

    it('shows a per-round truncation note scoped to the round whose own detail was capped, not its sibling', () => {
      const history = [reauditEvent({})];
      const rounds = [
        autoModeRound({
          round: 1,
          regressionDetailsJson: {
            regressions: [{ code: 'PDF-ALT-001', message: 'm', kind: 'true_regression' }],
            totalRegressions: 30,
            truncated: true,
          },
        }),
        autoModeRound({
          round: 2,
          regressionDetailsJson: {
            regressions: [{ code: 'PDF-HEAD-001', message: 'm2', kind: 'newly_revealed' }],
            totalRegressions: 1,
            truncated: false,
          },
        }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      expect(screen.getByText('Showing 1 of 30 regressions.')).toBeInTheDocument();
      expect(screen.queryByText('Showing 1 of 1 regressions.')).not.toBeInTheDocument();
    });

    it('no longer falls back to the latest event\'s own regressionDetailsJson once more than one round is in scope -- each round must carry its own', () => {
      const history = [reauditEvent({
        regressionDetailsJson: {
          regressions: [{ code: 'PDF-EVENT-ONLY', message: 'should not appear -- not carried on either round', kind: 'newly_revealed' }],
          totalRegressions: 1,
          truncated: false,
        },
      })];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: { 'PDF-HEAD-001': 4 } }),
        autoModeRound({ round: 2, regressionsByCode: { 'PDF-ALT-001': 2 } }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText('PDF-EVENT-ONLY')).not.toBeInTheDocument();
      expect(within(dialog).getAllByText(/page-level detail isn't available for this round/i)).toHaveLength(2);
      expect(within(dialog).getByText('PDF-HEAD-001 ×4')).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-001 ×2')).toBeInTheDocument();
    });

    it('skips a round with no regressions at all rather than rendering an empty "Round N:" heading', () => {
      const history = [reauditEvent({})];
      const rounds = [
        autoModeRound({ round: 1 }),
        autoModeRound({ round: 2, regressionsByCode: { 'PDF-ALT-001': 2 } }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText('Round 1:')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Round 2:')).toBeInTheDocument();
    });

    it('skips a round whose byCode map is an empty object, not null, the same as one with no map at all (CodeRabbit #442)', () => {
      const history = [reauditEvent({})];
      const rounds = [
        autoModeRound({ round: 1, regressionsByCode: {} }),
        autoModeRound({ round: 2, regressionsByCode: { 'PDF-ALT-001': 2 } }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText('Round 1:')).not.toBeInTheDocument();
      expect(within(dialog).getByText('Round 2:')).toBeInTheDocument();
    });

    it('shows the empty state when none of several rounds has any regression detail or tally', () => {
      const history = [reauditEvent({})];
      const rounds = [
        autoModeRound({ round: 1 }),
        autoModeRound({ round: 2 }),
      ];

      renderDrilldown({ remediationHistory: history, rounds });

      expect(screen.getByText('No regression detail is available for this job.')).toBeInTheDocument();
    });
  });

  it('calls onClose when the footer Close button is clicked', () => {
    const onClose = vi.fn();
    render(
      <RegressionsDrilldown isOpen onClose={onClose} remediationHistory={[]} manualReauditDetail={null} />
    );
    const closeButtons = screen.getAllByRole('button', { name: 'Close' });
    closeButtons[closeButtons.length - 1].click();
    expect(onClose).toHaveBeenCalled();
  });
});
