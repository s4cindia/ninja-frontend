import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { RegressionsDrilldown } from './RegressionsDrilldown';
import type { RemediationHistoryRun, ReauditComparisonResult, Issue } from '@/types/pdf-remediation.types';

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
  isOpen?: boolean;
}) {
  return render(
    <RegressionsDrilldown
      isOpen={opts.isOpen ?? true}
      onClose={vi.fn()}
      remediationHistory={opts.remediationHistory ?? []}
      manualReauditDetail={opts.manualReauditDetail ?? null}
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
    it('renders the full issue list (code, severity, message, page) when its metrics match the latest history event', () => {
      const history = [reauditEvent({})];
      const detail = manualDetail(
        { regressionCount: 20, resolvedCount: 50, remainingCount: 756 },
        [issue({ code: 'PDF-ALT-001', severity: 'serious', message: 'Alt text missing again', page: 4, location: 'page 4' })],
      );

      renderDrilldown({ remediationHistory: history, manualReauditDetail: detail });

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

    it('falls back to the byCode tallies once the manual snapshot is stale (its metrics no longer match the latest event)', () => {
      const history = [reauditEvent({ regressionCount: 20, regressionsByCode: { 'PDF-ALT-001': 20 } })];
      // Stale: this manual detail's own regressionCount (5) no longer matches the latest event's (20) --
      // something else happened (another round) since this snapshot was captured.
      const detail = manualDetail(
        { regressionCount: 5, resolvedCount: 50, remainingCount: 756 },
        [issue({ code: 'PDF-STALE-001' })],
      );

      renderDrilldown({ remediationHistory: history, manualReauditDetail: detail });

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
