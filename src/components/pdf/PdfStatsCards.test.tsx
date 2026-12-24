import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { PdfStatsCards, type AutoTagInfo } from './PdfStatsCards';
import { isMatterhornIssue } from '@/utils/matterhorn';
import type { PdfAuditResult, PdfAuditIssue } from '@/types/pdf.types';
import type { AiAnalysis } from '@/components/remediation/IssueCard';
import type { AutoModeRound } from '@/hooks/useAutoMode';
import type { RemediationHistoryRun, ReauditComparisonResult } from '@/types/pdf-remediation.types';

const mockAuditResult = { issues: [] } as unknown as PdfAuditResult;

function round(overrides: Partial<AutoModeRound> & { round: number }): AutoModeRound {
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

function renderCard(
  autoTagInfo: AutoTagInfo | null,
  rounds?: AutoModeRound[],
  opts?: { remediationHistory?: RemediationHistoryRun[]; manualReauditDetail?: ReauditComparisonResult | null },
) {
  return render(
    <PdfStatsCards
      autoTagInfo={autoTagInfo}
      auditResult={mockAuditResult}
      aiSuggestions={new Map()}
      aiStats={null}
      matterhornIssueCount={0}
      isAnalyzingAi={false}
      aiProgress={null}
      onViewAutoTagReport={vi.fn()}
      onRetryAutoTag={vi.fn()}
      isRetryingAutoTag={false}
      jobId="job-1"
      rounds={rounds}
      remediationHistory={opts?.remediationHistory}
      manualReauditDetail={opts?.manualReauditDetail}
    />
  );
}

function issue(overrides: Partial<PdfAuditIssue> & { id: string }): PdfAuditIssue {
  return {
    ruleId: 'PDF-GENERIC-001',
    severity: 'moderate',
    message: 'Generic issue',
    description: 'Generic issue description',
    ...overrides,
  };
}

function suggestion(overrides: Partial<AiAnalysis> & { issueId: string }): AiAnalysis {
  return {
    id: `ai-${overrides.issueId}`,
    jobId: 'job-1',
    suggestionType: 'alt-text',
    value: 'a description',
    guidance: null,
    confidence: 0.9,
    rationale: 'because',
    model: 'gemini',
    applyMode: 'apply-to-pdf',
    status: 'pending',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides,
  };
}

function renderCoverageCard(opts: { issues: PdfAuditIssue[]; aiSuggestions: Map<string, AiAnalysis>; matterhornIssueCount?: number }) {
  return render(
    <PdfStatsCards
      autoTagInfo={null}
      auditResult={{ issues: opts.issues } as unknown as PdfAuditResult}
      aiSuggestions={opts.aiSuggestions}
      aiStats={null}
      matterhornIssueCount={opts.matterhornIssueCount ?? 0}
      isAnalyzingAi={false}
      aiProgress={null}
      onViewAutoTagReport={vi.fn()}
      onRetryAutoTag={vi.fn()}
      isRetryingAutoTag={false}
      jobId="job-1"
    />
  );
}

function collapseAutoTagCard() {
  fireEvent.click(screen.getByRole('button', { name: /Auto Tag/ }));
}

describe('PdfStatsCards — Auto Tag card status display', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows an informational, non-alarming message with no Retry button for already-tagged skips', () => {
    renderCard({ status: 'skipped', skipReason: 'already-tagged' });

    expect(screen.getByText('Document already tagged — audited existing structure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByText('Auto-tagging failed')).not.toBeInTheDocument();

    collapseAutoTagCard();
    expect(screen.getByText('Document already tagged')).toBeInTheDocument();
  });

  it('keeps the no-tagger-configured skip low-key with no Retry button', () => {
    renderCard({ status: 'skipped', skipReason: 'no-tagger-configured' });

    expect(screen.getByText('No tagger available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByText('Auto-tagging failed')).not.toBeInTheDocument();
  });

  it('still shows the failed state with a Retry button for a real failure', () => {
    renderCard({ status: 'failed', error: 'Adobe API timeout' });

    // The Auto Tag card is expanded by default, so the detail section
    // (with Retry) is already visible without collapsing first.
    expect(screen.getByText('Auto-tagging failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('still shows the complete state unaffected', () => {
    renderCard({ status: 'complete', taggerSource: 'seam-c', elementCounts: { figure: 2 } });

    collapseAutoTagCard();
    expect(screen.getByText(/Seam-C \(YOLO\)/)).toBeInTheDocument();
  });
});

describe('PdfStatsCards — strip-and-retag empty-shell indicator', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('a genuinely well-tagged skip (no completeness data) looks exactly as before — no regression', () => {
    renderCard({ status: 'skipped', skipReason: 'already-tagged' });

    expect(screen.getByText('Document already tagged — audited existing structure')).toBeInTheDocument();
    expect(screen.queryByText(/Existing structure incomplete/)).not.toBeInTheDocument();
    expect(screen.queryByText(/none carry real content types/)).not.toBeInTheDocument();
  });

  it('a well-tagged skip with completeness data confirming it is NOT an empty shell still looks normal', () => {
    renderCard({
      status: 'skipped',
      skipReason: 'already-tagged',
      structureTreeCompleteness: { totalElements: 40, semanticElements: 12, isEmptyShell: false },
    });

    expect(screen.getByText('Document already tagged — audited existing structure')).toBeInTheDocument();
    expect(screen.queryByText(/Existing structure incomplete/)).not.toBeInTheDocument();
  });

  it('an unresolved empty-shell skip shows the amber warning with the element count, not the calm blue message', () => {
    renderCard({
      status: 'skipped',
      skipReason: 'already-tagged',
      structureTreeCompleteness: { totalElements: 40, semanticElements: 0, isEmptyShell: true },
    });

    // Detail section (with the element count) is visible by default — expanded.
    expect(screen.getByText(/Existing structure has 40 element\(s\) but none carry real content types/)).toBeInTheDocument();
    expect(screen.queryByText('Document already tagged — audited existing structure')).not.toBeInTheDocument();

    collapseAutoTagCard();
    expect(screen.getByText('Existing structure incomplete')).toBeInTheDocument();
  });

  it('appends the retag-attempted-but-failed note only for failed-retag-error, not failed-strip-bailed', () => {
    const { unmount } = renderCard({
      status: 'skipped',
      skipReason: 'already-tagged',
      structureTreeCompleteness: { totalElements: 10, semanticElements: 0, isEmptyShell: true },
      retagOutcome: 'failed-strip-bailed',
    });
    expect(screen.queryByText(/Automatic re-tagging was attempted but failed/)).not.toBeInTheDocument();
    unmount();

    renderCard({
      status: 'skipped',
      skipReason: 'already-tagged',
      structureTreeCompleteness: { totalElements: 10, semanticElements: 0, isEmptyShell: true },
      retagOutcome: 'failed-retag-error',
    });
    expect(screen.getByText(/Automatic re-tagging was attempted but failed/)).toBeInTheDocument();
  });

  it('a successful retag shows the normal green complete state plus "(retagged)" and the strip-and-retag note', () => {
    renderCard({
      status: 'complete',
      taggerSource: 'seam-c',
      elementCounts: { figure: 3 },
      retagOutcome: 'success',
    });

    // Detail section (with the strip-and-retag note) is visible by default — expanded.
    expect(screen.getByText(/stripped and re-tagged from scratch/)).toBeInTheDocument();

    collapseAutoTagCard();
    expect(screen.getByText(/Seam-C \(YOLO\)\s*\(retagged\)/)).toBeInTheDocument();
  });

  it('a normal first-time complete tag (no retagOutcome) shows no "(retagged)" suffix or strip note', () => {
    renderCard({ status: 'complete', taggerSource: 'seam-c', elementCounts: { figure: 3 } });

    expect(screen.queryByText(/retagged/)).not.toBeInTheDocument();
    expect(screen.queryByText(/stripped and re-tagged from scratch/)).not.toBeInTheDocument();
  });
});

describe('PdfStatsCards — post-fix validation resolution rate', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows the backend-computed percentage as-is, without multiplying by 100 again', () => {
    renderCard({
      status: 'complete',
      postRemediationStatus: 'complete',
      postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 12, remaining: 1092, regressions: 0, resolutionRate: 1.0869565217391304 },
    });

    expect(screen.getByText('Post-fix validation · 1% resolved')).toBeInTheDocument();
    expect(screen.queryByText(/109% resolved/)).not.toBeInTheDocument();
  });

  it('shows the amber failed banner, not a resolution percentage, when post-fix validation failed', () => {
    renderCard({ status: 'complete', postRemediationStatus: 'failed' });

    expect(screen.getByText('Post-fix validation failed')).toBeInTheDocument();
    expect(screen.queryByText(/resolved/)).not.toBeInTheDocument();
  });

  it('shows the pending "Validating fixes…" banner while post-fix validation is in progress', () => {
    renderCard({ status: 'complete', postRemediationStatus: 'pending' });

    expect(screen.getByText('Validating fixes…')).toBeInTheDocument();
  });

  it('explains "resolved" on click, so an operator does not have to ask what it means', () => {
    renderCard({
      status: 'complete',
      postRemediationStatus: 'complete',
      postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 50, remaining: 756, regressions: 20, resolutionRate: 6.44 },
    });

    fireEvent.click(screen.getByText('50', { selector: 'strong' }));
    expect(screen.getByText(/independently confirmed are now actually fixed/)).toBeInTheDocument();
  });

  describe('regressions drill-down (R02-F01)', () => {
    it('still shows the existing tooltip explanation on hover, and opens the drill-down dialog on click instead of toggling it', () => {
      renderCard({
        status: 'complete',
        postRemediationStatus: 'complete',
        postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 50, remaining: 756, regressions: 20, resolutionRate: 6.44 },
      });

      const regressionsButton = screen.getByRole('button', { name: /regressions/ });
      fireEvent.mouseEnter(regressionsButton.parentElement!);
      expect(screen.getByText(/fixed in an earlier round but reappeared/)).toBeInTheDocument();

      fireEvent.click(regressionsButton);
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Regressions')).toBeInTheDocument();
    });

    it('renders the per-code tallies in the dialog when no richer detail is available for the run', () => {
      const history: RemediationHistoryRun[] = [{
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
          regressionsByCode: { 'PDF-ALT-001': 20 },
        }],
      }];

      renderCard(
        {
          status: 'complete',
          postRemediationStatus: 'complete',
          postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 50, remaining: 756, regressions: 20, resolutionRate: 6.44 },
        },
        undefined,
        { remediationHistory: history },
      );

      fireEvent.click(screen.getByRole('button', { name: /regressions/ }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText(/page-level detail isn't available/i)).toBeInTheDocument();
      expect(within(dialog).getByText('PDF-ALT-001 ×20')).toBeInTheDocument();
    });
  });

  describe('cumulative across rounds (D-21)', () => {
    it('sums resolved/regressions across every round instead of showing only the last round', () => {
      renderCard(
        {
          status: 'complete',
          postRemediationStatus: 'complete',
          // Last round alone: 30 resolved, 756 remaining, 5 regressions.
          postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 30, remaining: 756, regressions: 5, resolutionRate: 3.8 },
        },
        [
          round({ round: 1, resolved: 20, remaining: 786, regressions: 3 }),
          round({ round: 2, resolved: 30, remaining: 756, regressions: 5 }),
        ]
      );

      // resolved: 20 + 30 = 50; regressions: 3 + 5 = 8; remaining: last round's 756 (not summed).
      fireEvent.click(screen.getByText('50', { selector: 'strong' }));
      expect(screen.getByText('756', { selector: 'strong' })).toBeInTheDocument();
      expect(screen.getByText('8', { selector: 'strong' })).toBeInTheDocument();
      // resolutionRate recomputed from the cumulative totals: 50 / (50 + 756) ≈ 6%, not the last round's 3.8%.
      expect(screen.getByText('Post-fix validation · 6% resolved')).toBeInTheDocument();
    });

    it('falls back to the single-round snapshot untouched when no round history is passed (e.g. a manual remediation pass)', () => {
      renderCard({
        status: 'complete',
        postRemediationStatus: 'complete',
        postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 50, remaining: 756, regressions: 20, resolutionRate: 6.44 },
      });

      expect(screen.getByText('Post-fix validation · 6% resolved')).toBeInTheDocument();
      expect(screen.getByText('50', { selector: 'strong' })).toBeInTheDocument();
      expect(screen.getByText('756', { selector: 'strong' })).toBeInTheDocument();
      expect(screen.getByText('20', { selector: 'strong' })).toBeInTheDocument();
    });

    it('falls back to the single-round snapshot when rounds is an empty array', () => {
      renderCard(
        {
          status: 'complete',
          postRemediationStatus: 'complete',
          postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 12, remaining: 1092, regressions: 0, resolutionRate: 1.0869565217391304 },
        },
        []
      );

      expect(screen.getByText('Post-fix validation · 1% resolved')).toBeInTheDocument();
    });
  });

  it('explains the Total Issues count as remaining + regressions once post-fix validation has run', () => {
    render(
      <PdfStatsCards
        autoTagInfo={{
          status: 'complete',
          postRemediationStatus: 'complete',
          postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 50, remaining: 756, regressions: 20, resolutionRate: 6.44 },
        } as AutoTagInfo}
        auditResult={{ issues: [issue({ id: '1' }), issue({ id: '2' })] } as unknown as PdfAuditResult}
        aiSuggestions={new Map()}
        aiStats={null}
        matterhornIssueCount={0}
        isAnalyzingAi={false}
        aiProgress={null}
        onViewAutoTagReport={vi.fn()}
        onRetryAutoTag={vi.fn()}
        isRetryingAutoTag={false}
        jobId="job-1"
      />
    );

    fireEvent.click(screen.getByText('Total Issues'));
    expect(screen.getByText('2 = 756 still open + 20 regressed in the last re-audit round.')).toBeInTheDocument();
  });

  it('shows page and validator progress together once both are populated', () => {
    renderCard({
      status: 'complete',
      postRemediationStatus: 'pending',
      postRemediationProgress: {
        currentPage: 207,
        totalPages: 414,
        completedValidators: 4,
        totalValidators: 8,
        currentValidator: 'Tables',
        updatedAt: '2026-08-27T03:34:53.907Z',
      },
    });

    expect(screen.getByText('Re-validating fixes: Page 207 of 414 · Tables (4/8)')).toBeInTheDocument();
    expect(screen.queryByText('Validating fixes…')).not.toBeInTheDocument();
  });

  it('shows only page progress when validator fields are still at their initial/absent state', () => {
    renderCard({
      status: 'complete',
      postRemediationStatus: 'pending',
      postRemediationProgress: { currentPage: 12, totalPages: 414 },
    });

    expect(screen.getByText('Re-validating fixes: Page 12 of 414')).toBeInTheDocument();
  });

  it('falls back to the plain "Validating fixes…" message when progress is absent', () => {
    renderCard({
      status: 'complete',
      postRemediationStatus: 'pending',
      postRemediationProgress: {},
    });

    expect(screen.getByText('Validating fixes…')).toBeInTheDocument();
  });
});

describe('PdfStatsCards — AI Analysis in-progress label', () => {
  beforeEach(() => {
    // "ai" card defaults to expanded, but a prior test elsewhere in this
    // file may have persisted a collapsed state to the same storage key.
    localStorage.clear();
  });

  it('calls the in-progress count "suggestions", not "issues" (analyzed/total count AiAnalysis suggestions produced so far, not raw issues)', () => {
    render(
      <PdfStatsCards
        autoTagInfo={null}
        auditResult={mockAuditResult}
        aiSuggestions={new Map()}
        aiStats={null}
        matterhornIssueCount={0}
        isAnalyzingAi={true}
        aiProgress={{ analyzed: 3, total: 10 }}
        onViewAutoTagReport={vi.fn()}
        onRetryAutoTag={vi.fn()}
        isRetryingAutoTag={false}
        jobId="job-1"
      />
    );

    expect(screen.getByText('Analyzing 3 / 10 suggestions…')).toBeInTheDocument();
    expect(screen.queryByText(/issues…/)).not.toBeInTheDocument();
  });
});

describe('PdfStatsCards — AI coverage stats (stale-suggestion filtering)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('regression: does not exceed 100% AI coverage when aiSuggestions contains a stale entry whose issueId no longer exists in the current issue set (e.g. auditResult and aiSuggestions reflecting different Auto Mode rounds)', () => {
    renderCoverageCard({
      issues: [issue({ id: 'issue-1' }), issue({ id: 'issue-2' })],
      aiSuggestions: new Map([
        ['issue-1', suggestion({ issueId: 'issue-1' })],
        ['issue-2', suggestion({ issueId: 'issue-2' })],
        // Stale — from a round whose issue set has since shrunk; issue-3 no
        // longer exists in the current auditResult.
        ['issue-3', suggestion({ issueId: 'issue-3' })],
        ['issue-4', suggestion({ issueId: 'issue-4' })],
      ]),
    });

    // 2 current issues, 2 of the 4 suggestions match them -> 100%, not 200%.
    expect(screen.getByText('100% AI coverage')).toBeInTheDocument();
    expect(screen.queryByText(/200% AI coverage/)).not.toBeInTheDocument();
  });

  it('regression: excludes a stale suggestion from the AI suggestions summary count entirely, not just from the percentage', () => {
    renderCoverageCard({
      issues: [issue({ id: 'issue-1' })],
      aiSuggestions: new Map([
        ['issue-1', suggestion({ issueId: 'issue-1' })],
        ['issue-stale', suggestion({ issueId: 'issue-stale' })],
      ]),
    });

    // The Issues card is expanded by default — collapse it to see the
    // "N AI suggestions" summary metric (only shown collapsed).
    fireEvent.click(screen.getByRole('button', { name: /Issues/ }));

    const label = screen.getByText('AI suggestions');
    expect(label.previousElementSibling).toHaveTextContent('1');
  });

  it('counts a suggestion normally when its issueId matches a current issue — no false negative from the filter', () => {
    renderCoverageCard({
      issues: [issue({ id: 'issue-1' }), issue({ id: 'issue-2' })],
      aiSuggestions: new Map([
        ['issue-1', suggestion({ issueId: 'issue-1', applyMode: 'apply-to-pdf' })],
      ]),
    });

    expect(screen.getByText('50% AI coverage')).toBeInTheDocument();
  });

  it('a fully stale suggestion set (no overlap with current issues at all) shows 0% coverage, not a crash or a nonsensical ratio', () => {
    renderCoverageCard({
      issues: [issue({ id: 'issue-1' })],
      aiSuggestions: new Map([
        ['issue-old-1', suggestion({ issueId: 'issue-old-1' })],
        ['issue-old-2', suggestion({ issueId: 'issue-old-2' })],
      ]),
    });

    expect(screen.queryByText(/\d+% AI coverage/)).not.toBeInTheDocument();
    expect(screen.queryByText('AI suggestions')).not.toBeInTheDocument();
  });
});

describe('PdfStatsCards — Matterhorn count vs AI Fixes count consistency', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('regression: an issue matched only via category (no matching code prefix, no matterhornCheckpoint) is counted as Matterhorn and its AI fix is attributed there too — not split across the Matterhorn header count and the Others AI-fix bucket', () => {
    // This issue is exactly the case that used to divide the codebase's three
    // independent Matterhorn classifiers: no matterhornCheckpoint, no code
    // prefix match, only a category match. matterhornIssueCount is computed
    // here the same way PdfAuditResultsPage now computes it — via the shared
    // classifier — which is the only way these two numbers can ever agree.
    const categoryOnlyIssue: PdfAuditIssue & { category: string } = {
      ...issue({ id: 'issue-cat', ruleId: 'RULE-CAT-1' }),
      category: 'headings',
    };

    renderCoverageCard({
      issues: [categoryOnlyIssue],
      aiSuggestions: new Map([
        ['issue-cat', suggestion({ issueId: 'issue-cat', applyMode: 'apply-to-pdf' })],
      ]),
      matterhornIssueCount: [categoryOnlyIssue].filter(isMatterhornIssue).length,
    });

    expect(screen.getByText('Matterhorn (1)')).toBeInTheDocument();
    expect(screen.getByText('Others (0)')).toBeInTheDocument();

    const matterhornSection = screen.getByText('Matterhorn (1)').parentElement!;
    const aiFixesLabel = within(matterhornSection).getByText('AI Fixes');
    expect(aiFixesLabel.nextElementSibling).toHaveTextContent('1');

    const othersSection = screen.getByText('Others (0)').parentElement!;
    expect(within(othersSection).getByText('No AI coverage')).toBeInTheDocument();
    expect(within(othersSection).queryByText('AI Fixes')).not.toBeInTheDocument();
  });

  it('regression: reproduces the pre-fix mismatch when the caller passes a narrower count than the card would classify internally — proves the assertions above actually exercise real drift, not a tautology', () => {
    // Simulates the OLD, pre-fix PdfAuditResultsPage: it never checked
    // category, so it would have passed 0 here for this issue even though
    // the card's own (already category-aware) internal classifier counts it
    // as Matterhorn. This is the exact "Matterhorn count vs AI Fixes count"
    // mismatch symptom — the fix's job was to make this scenario impossible
    // by construction, not just to pass in isolation.
    const categoryOnlyIssue: PdfAuditIssue & { category: string } = {
      ...issue({ id: 'issue-cat', ruleId: 'RULE-CAT-1' }),
      category: 'headings',
    };

    renderCoverageCard({
      issues: [categoryOnlyIssue],
      aiSuggestions: new Map([
        ['issue-cat', suggestion({ issueId: 'issue-cat', applyMode: 'apply-to-pdf' })],
      ]),
      matterhornIssueCount: 0,
    });

    // Header count says 0 Matterhorn issues, yet the fix still lands in the
    // Matterhorn bucket internally — the exact inconsistency a caller must
    // never be able to produce once it uses the shared classifier.
    expect(screen.getByText('Matterhorn (0)')).toBeInTheDocument();
    const matterhornSection = screen.getByText('Matterhorn (0)').parentElement!;
    expect(within(matterhornSection).getByText('AI Fixes')).toBeInTheDocument();
  });
});

describe('PdfStatsCards — advisory issues excluded from severity counts (ninja-backend #1054)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('excludes an advisory issue from Total Issues and from the Others count', () => {
    const scoredIssue = issue({ id: 'issue-scored', ruleId: 'RULE-SCORED-1' });
    const advisoryIssue = issue({ id: 'issue-advisory', ruleId: 'SYNTH-LINK-NO-TEXT', advisory: true });

    renderCoverageCard({
      issues: [scoredIssue, advisoryIssue],
      aiSuggestions: new Map(),
      matterhornIssueCount: 0,
    });

    // Total Issues headline -- 1, not 2 (the advisory issue is excluded).
    const totalLabel = screen.getByText('Total Issues');
    expect(totalLabel.previousElementSibling).toHaveTextContent('1');

    // Others count also excludes it.
    expect(screen.getByText('Others (1)')).toBeInTheDocument();
  });

  it('shows the advisory count under a "Best practice (not scored)" label, and omits it entirely when there are no advisory issues', () => {
    const advisoryIssue = issue({ id: 'issue-advisory', ruleId: 'SYNTH-LINK-NO-TEXT', advisory: true });

    const { rerender } = renderCoverageCard({
      issues: [advisoryIssue],
      aiSuggestions: new Map(),
      matterhornIssueCount: 0,
    });

    expect(screen.getByText('Best practice (not scored)')).toBeInTheDocument();
    const label = screen.getByText('Best practice (not scored)');
    expect(label.nextElementSibling).toHaveTextContent('1');

    rerender(
      <PdfStatsCards
        autoTagInfo={null}
        auditResult={{ issues: [issue({ id: 'issue-scored', ruleId: 'RULE-SCORED-1' })] } as unknown as PdfAuditResult}
        aiSuggestions={new Map()}
        aiStats={null}
        matterhornIssueCount={0}
        isAnalyzingAi={false}
        aiProgress={null}
        onViewAutoTagReport={vi.fn()}
        onRetryAutoTag={vi.fn()}
        isRetryingAutoTag={false}
        jobId="job-1"
      />
    );

    expect(screen.queryByText('Best practice (not scored)')).not.toBeInTheDocument();
  });
});
