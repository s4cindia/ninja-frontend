import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, type Mocked } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IssueCard, type AiAnalysis } from './IssueCard';
import { api } from '@/services/api';
import type { PdfAuditIssue } from '@/types/pdf.types';

// Keeps the real (pure) getErrorMessage/getRemediationCycleLockDetails/
// isAutoModeLockHeldError/remediationCycleSourceMessage — a blanket
// automock would stub these to return undefined, making tests of the
// 409-lock-conflict handling meaningless.
vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api');
  return {
    ...actual,
    api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  };
});

// The real default export is a callable function with .success/.error/etc
// attached -- applyMutation's onError calls toast(...) directly (not just
// toast.success/toast.error), so the mock must stay callable too.
vi.mock('react-hot-toast', () => {
  const toastFn = vi.fn() as unknown as ((...args: unknown[]) => void) & {
    success: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  toastFn.success = vi.fn();
  toastFn.error = vi.fn();
  return { default: toastFn };
});
import toast from 'react-hot-toast';

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

// Mock EPUB/Generic issue
const mockEpubIssue = {
  id: 'issue-1',
  code: 'EPUB-001',
  message: 'Missing alternative text for image',
  severity: 'critical',
  confidence: 0.98,
  fixType: 'autofix' as const,
  status: 'pending',
  location: 'chapter1.xhtml, line 42',
  source: 'js-auditor',
};

// Mock PDF issue
const mockPdfIssue: PdfAuditIssue = {
  id: 'pdf-issue-1',
  ruleId: 'PDF-ALT-001',
  severity: 'critical',
  message: 'Image missing alternative text',
  description: 'Figure element does not have alternative text',
  pageNumber: 5,
  elementPath: '/Document/Page[5]/Figure[1]',
  matterhornCheckpoint: '01-003',
  wcagCriteria: ['1.1.1'],
  suggestedFix: 'Add Alt attribute to Figure element',
};

describe('IssueCard', () => {
  describe('EPUB/Generic Issues', () => {
    it('renders basic EPUB issue information', () => {
      renderWithQuery(<IssueCard issue={mockEpubIssue} />);

      expect(screen.getByText('EPUB-001')).toBeInTheDocument();
      expect(screen.getByText('Missing alternative text for image')).toBeInTheDocument();
      expect(screen.getByText('critical')).toBeInTheDocument();
    });

    it('displays location for EPUB issues', () => {
      renderWithQuery(<IssueCard issue={mockEpubIssue} />);

      expect(screen.getByText('chapter1.xhtml, line 42')).toBeInTheDocument();
    });

    it('shows confidence badge for EPUB issues', () => {
      renderWithQuery(<IssueCard issue={mockEpubIssue} />);

      expect(screen.getByText('98% confident')).toBeInTheDocument();
    });

    it('shows fix type badge for EPUB issues', () => {
      renderWithQuery(<IssueCard issue={mockEpubIssue} />);

      expect(screen.getByText('Auto-Fix')).toBeInTheDocument();
    });

    it('applies severity-based styling', () => {
      const { container } = renderWithQuery(<IssueCard issue={mockEpubIssue} />);

      const card = container.querySelector('.border-red-200.bg-red-50');
      expect(card).toBeInTheDocument();
    });

    it('calls onClick when card is clicked', () => {
      const onClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockEpubIssue} onClick={onClick} />);

      const card = screen.getByRole('button');
      fireEvent.click(card);

      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('is keyboard accessible when onClick is provided', () => {
      const onClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockEpubIssue} onClick={onClick} />);

      const card = screen.getByRole('button');
      fireEvent.keyDown(card, { key: 'Enter' });

      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('PDF Issues', () => {
    it('renders basic PDF issue information', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.getByText('PDF-ALT-001')).toBeInTheDocument();
      expect(screen.getByText('Image missing alternative text')).toBeInTheDocument();
      expect(screen.getByText('critical')).toBeInTheDocument();
    });

    it('displays PDF icon for PDF issues', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      const icon = screen.getByLabelText('PDF issue');
      expect(icon).toBeInTheDocument();
    });

    it('displays page number badge', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.getByText('Page 5')).toBeInTheDocument();
    });

    it('displays element path instead of location', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.getByText('/Document/Page[5]/Figure[1]')).toBeInTheDocument();
    });

    it('shows Matterhorn checkpoint when showMatterhorn is true', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} showMatterhorn={true} />);

      expect(screen.getByText('01-003')).toBeInTheDocument();
    });

    it('hides Matterhorn checkpoint when showMatterhorn is false', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} showMatterhorn={false} />);

      expect(screen.queryByText('01-003')).not.toBeInTheDocument();
    });

    it('calls onPageClick when page badge is clicked', () => {
      const onPageClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockPdfIssue} onPageClick={onPageClick} />);

      const pageBadge = screen.getByText('Page 5');
      fireEvent.click(pageBadge);

      expect(onPageClick).toHaveBeenCalledWith(5);
    });

    it('does not trigger onPageClick when page badge click is disabled', () => {
      const onPageClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      const pageBadge = screen.getByText('Page 5');
      fireEvent.click(pageBadge);

      expect(onPageClick).not.toHaveBeenCalled();
    });

    it('opens Matterhorn documentation link in new tab', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} showMatterhorn={true} />);

      const link = screen.getByText('01-003').closest('a');
      expect(link).toHaveAttribute('href', 'https://www.pdfa.org/resource/the-matterhorn-protocol/');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('does not show fix type or confidence badges for PDF issues', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.queryByText('Auto-Fix')).not.toBeInTheDocument();
      expect(screen.queryByText(/confident/)).not.toBeInTheDocument();
    });

    it('handles PDF issue without page number', () => {
      const issueWithoutPage = { ...mockPdfIssue, pageNumber: undefined };
      renderWithQuery(<IssueCard issue={issueWithoutPage} />);

      expect(screen.queryByText(/^Page \d+$/)).not.toBeInTheDocument();
    });

    it('handles PDF issue without Matterhorn checkpoint', () => {
      const issueWithoutMatterhorn = { ...mockPdfIssue, matterhornCheckpoint: undefined };
      renderWithQuery(<IssueCard issue={issueWithoutMatterhorn} showMatterhorn={true} />);

      expect(screen.queryByText(/01-003/)).not.toBeInTheDocument();
    });

    it('shows a provenance badge for an issue from an external validator', () => {
      const veraPdfIssue = { ...mockPdfIssue, source: 'verapdf' };
      renderWithQuery(<IssueCard issue={veraPdfIssue} />);

      expect(screen.getByText('veraPDF')).toBeInTheDocument();
    });

    it('shows a provenance badge for an issue from Ninja\'s own checks', () => {
      const ninjaIssue = { ...mockPdfIssue, source: 'alt-text-validator' };
      renderWithQuery(<IssueCard issue={ninjaIssue} />);

      expect(screen.getByText('Ninja')).toBeInTheDocument();
    });

    it('does not show a provenance badge when source is absent (issues audited before external validators shipped)', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.queryByText('Ninja')).not.toBeInTheDocument();
      expect(screen.queryByText('veraPDF')).not.toBeInTheDocument();
      expect(screen.queryByText('pdfa11y')).not.toBeInTheDocument();
    });

    it('shows a "Best practice (not scored)" label for an advisory issue', () => {
      const advisoryIssue = { ...mockPdfIssue, advisory: true };
      renderWithQuery(<IssueCard issue={advisoryIssue} />);

      expect(screen.getByText('Best practice (not scored)')).toBeInTheDocument();
    });

    it('does not show the advisory label for a normal (non-advisory) issue', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} />);

      expect(screen.queryByText('Best practice (not scored)')).not.toBeInTheDocument();
    });

    it('stops event propagation when page badge is clicked', () => {
      const onClick = vi.fn();
      const onPageClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockPdfIssue} onClick={onClick} onPageClick={onPageClick} />);

      const pageBadge = screen.getByText('Page 5');
      fireEvent.click(pageBadge);

      expect(onPageClick).toHaveBeenCalledWith(5);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('stops event propagation when Matterhorn link is clicked', () => {
      const onClick = vi.fn();
      renderWithQuery(<IssueCard issue={mockPdfIssue} onClick={onClick} showMatterhorn={true} />);

      const matterhornLink = screen.getByText('01-003');
      fireEvent.click(matterhornLink);

      expect(onClick).not.toHaveBeenCalled();
    });
  });

  describe('Different Severity Levels', () => {
    it.each([
      ['critical', 'bg-red-50', 'bg-red-100'],
      ['serious', 'bg-orange-50', 'bg-orange-100'],
      ['moderate', 'bg-yellow-50', 'bg-yellow-100'],
      ['minor', 'bg-blue-50', 'bg-blue-100'],
    ])('applies correct styling for %s severity', (severity, bgClass, badgeClass) => {
      const issue = { ...mockEpubIssue, severity };
      const { container } = renderWithQuery(<IssueCard issue={issue} />);

      expect(container.querySelector(`.${bgClass}`)).toBeInTheDocument();
      expect(container.querySelector(`.${badgeClass}`)).toBeInTheDocument();
    });
  });

  describe('Custom Styling', () => {
    it('applies custom className', () => {
      const { container } = renderWithQuery(
        <IssueCard issue={mockEpubIssue} className="custom-class" />
      );

      expect(container.querySelector('.custom-class')).toBeInTheDocument();
    });
  });

  describe('Edge Cases', () => {
    it('handles issue without optional fields', () => {
      const minimalIssue = {
        id: 'minimal-1',
        code: 'TEST-001',
        message: 'Test issue',
        severity: 'minor',
        status: 'pending',
      };

      renderWithQuery(<IssueCard issue={minimalIssue} />);

      expect(screen.getByText('TEST-001')).toBeInTheDocument();
      expect(screen.getByText('Test issue')).toBeInTheDocument();
    });
  });

  describe('Comparison Study remediation-timer wiring', () => {
    const mockApi = api as Mocked<typeof api>;
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'A description',
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    beforeEach(() => {
      mockApi.post.mockReset();
      mockApi.patch.mockReset();
    });

    it('calls recordApplied after a successful Apply', async () => {
      mockApi.post.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'applied' } } });
      const recordApplied = vi.fn();
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} recordApplied={recordApplied} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      await waitFor(() => expect(recordApplied).toHaveBeenCalledTimes(1));
    });

    it('calls recordSuggestionDecision("rejected") after a successful Dismiss', async () => {
      mockApi.patch.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'rejected' } } });
      const recordSuggestionDecision = vi.fn();
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={mockAiSuggestion}
          recordSuggestionDecision={recordSuggestionDecision}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

      await waitFor(() => expect(recordSuggestionDecision).toHaveBeenCalledWith('rejected'));
    });

    it('does not record a decision when the resulting status is neither approved nor rejected', async () => {
      // Guards the "check the actual status, don't assume" requirement — this
      // mutation may be reused for other transitions, so a response that isn't
      // a clean approve/reject must not be misrecorded as either.
      mockApi.patch.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'pending' } } });
      const recordSuggestionDecision = vi.fn();
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={mockAiSuggestion}
          recordSuggestionDecision={recordSuggestionDecision}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

      await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
      expect(recordSuggestionDecision).not.toHaveBeenCalled();
    });

    it('does not throw when recorder props are omitted (IssueCard is also used outside Comparison Study)', async () => {
      mockApi.post.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'applied' } } });
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
    });
  });

  describe('Remediation-cycle lock gating', () => {
    const mockApi = api as Mocked<typeof api>;
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'A description',
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    beforeEach(() => {
      mockApi.post.mockReset();
      mockApi.patch.mockReset();
    });

    it('regression: the Apply button is disabled and explains what is running when remediationCycleInProgress is true — Approve/Dismiss stay enabled since they do not touch the PDF', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={mockAiSuggestion}
          remediationCycleInProgress={true}
          remediationCycleSource="apply_all"
        />
      );

      const applyButton = screen.getByRole('button', { name: 'Apply' });
      expect(applyButton).toBeDisabled();
      expect(applyButton).toHaveAttribute('title', expect.stringMatching(/Applying fixes is still in progress/));
      expect(screen.getByRole('button', { name: 'Approve' })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: 'Dismiss' })).not.toBeDisabled();
    });

    it('regression: a 409 REMEDIATION_CYCLE_IN_PROGRESS error on Apply shows a transient message and notifies the caller to re-poll, instead of a generic failure toast', async () => {
      mockApi.post.mockRejectedValue({
        isAxiosError: true,
        message: 'Conflict',
        response: { status: 409, data: { error: { code: 'REMEDIATION_CYCLE_IN_PROGRESS', message: 'locked', details: { source: 'apply_single' } } } },
      });
      const onApplyError = vi.fn();
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} onApplyError={onApplyError} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      await waitFor(() => expect(onApplyError).toHaveBeenCalledTimes(1));
    });

    it('regression: a non-lock Apply error still notifies the caller to re-poll (any error could mean a cycle just started server-side)', async () => {
      mockApi.post.mockRejectedValue({ isAxiosError: true, message: 'Network Error', response: undefined });
      const onApplyError = vi.fn();
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} onApplyError={onApplyError} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

      await waitFor(() => expect(onApplyError).toHaveBeenCalledTimes(1));
    });
  });

  describe('Approve action (issue #295 — Apply All Approved was unreachable)', () => {
    const mockApi = api as Mocked<typeof api>;
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'A description',
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    beforeEach(() => {
      mockApi.post.mockReset();
      mockApi.patch.mockReset();
    });

    it('shows Approve, Apply, and Dismiss for a pending apply-to-pdf suggestion', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
    });

    it('clicking Approve PATCHes status: approved', async () => {
      mockApi.patch.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'approved' } } });
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

      await waitFor(() => {
        expect(mockApi.patch).toHaveBeenCalledWith('/pdf/job-1/ai-analysis/pdf-issue-1', { status: 'approved' });
      });
    });

    it('records an "accepted" suggestion decision after approving', async () => {
      mockApi.patch.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'approved' } } });
      const recordSuggestionDecision = vi.fn();
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={mockAiSuggestion}
          recordSuggestionDecision={recordSuggestionDecision}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

      await waitFor(() => expect(recordSuggestionDecision).toHaveBeenCalledWith('accepted'));
    });

    it('shows an Approved indicator with Apply/Dismiss still available, and no Approve button, once approved', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...mockAiSuggestion, status: 'approved' }} />
      );

      expect(screen.getByText('Approved')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
    });

    // Backend PR #1129: approve/reject (updateStatus) is rejected with a 409
    // while Auto Mode's own cycle holds the job's lock.
    it('shows the Auto Mode message, not the raw lock error, when Dismiss hits the 409 lock-held error', async () => {
      (toast.error as ReturnType<typeof vi.fn>).mockClear();
      mockApi.patch.mockRejectedValue({
        isAxiosError: true,
        message: 'Conflict',
        response: {
          status: 409,
          data: {
            error: {
              code: 'REMEDIATION_CYCLE_LOCK_HELD',
              message: "Another remediation cycle (source: auto_mode_loop) currently holds this job's lock -- the loop cannot start yet.",
            },
          },
        },
      });
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

      await waitFor(() => expect(mockApi.patch).toHaveBeenCalled());
      expect(toast.error).toHaveBeenCalledWith('Auto Mode is running on this job; try again when it finishes');
      expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('the loop cannot start yet'));
    });
  });

  describe('disableManualActions (Comparison Study Auto Mode)', () => {
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'A description',
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    it('disables Approve, Apply, and Dismiss when disableManualActions is true, with an explanatory title', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} disableManualActions={true} />
      );

      const approveButton = screen.getByRole('button', { name: 'Approve' });
      const applyButton = screen.getByRole('button', { name: 'Apply' });
      const dismissButton = screen.getByRole('button', { name: 'Dismiss' });

      expect(approveButton).toBeDisabled();
      expect(applyButton).toBeDisabled();
      expect(dismissButton).toBeDisabled();
      expect(approveButton).toHaveAttribute('title', expect.stringMatching(/Auto Remediation is running/));
      expect(applyButton).toHaveAttribute('title', expect.stringMatching(/Auto Remediation is running/));
      expect(dismissButton).toHaveAttribute('title', expect.stringMatching(/Auto Remediation is running/));
    });

    it('disables the already-approved state\'s Apply/Dismiss too, not just the pending Approve button', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, status: 'approved' }}
          disableManualActions={true}
        />
      );

      expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
    });

    it('leaves Approve, Apply, and Dismiss enabled when disableManualActions is false (default)', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      expect(screen.getByRole('button', { name: 'Approve' })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: 'Dismiss' })).not.toBeDisabled();
    });
  });

  describe('Auto-approved badge (Comparison Study Auto Mode)', () => {
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'A description',
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'approved',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    it('shows "Auto-approved" next to the Approved indicator when approvedBy is auto-mode', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, status: 'approved', approvedBy: 'auto-mode' }}
        />
      );

      expect(screen.getByText('Approved')).toBeInTheDocument();
      expect(screen.getByText('Auto-approved')).toBeInTheDocument();
    });

    it('shows "Auto-approved" next to the Applied indicator when approvedBy is auto-mode', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, status: 'applied', approvedBy: 'auto-mode' }}
        />
      );

      expect(screen.getByText('Applied')).toBeInTheDocument();
      expect(screen.getByText('Auto-approved')).toBeInTheDocument();
    });

    it('does not show the badge when approved by an operator', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, status: 'approved', approvedBy: 'operator' }}
        />
      );

      expect(screen.getByText('Approved')).toBeInTheDocument();
      expect(screen.queryByText('Auto-approved')).not.toBeInTheDocument();
    });

    it('does not show the badge when approvedBy is absent (suggestions created before this field existed)', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...mockAiSuggestion, status: 'approved' }} />
      );

      expect(screen.getByText('Approved')).toBeInTheDocument();
      expect(screen.queryByText('Auto-approved')).not.toBeInTheDocument();
    });
  });

  // QC brief Theme B (internal 2026-11-23 QC brief): a fix
  // was applied but a later audit re-detected the identical finding --
  // resolveSuggestionStatus resets status away from 'applied' and sets this
  // flag instead, so the card must surface it as its own warning, distinct
  // from the normal pending state, while still offering the normal
  // Approve/Apply/Dismiss actions (a human must still be able to act on it).
  describe('appliedButUnresolved ("Applied – still detected")', () => {
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'bookmark-generate',
      value: 'Front Matter',
      guidance: null,
      confidence: 0.85,
      rationale: 'because',
      model: 'rule-based',
      applyMode: 'apply-to-pdf',
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    it('shows the "Applied – still detected" badge and explanatory copy when the flag is set', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, appliedButUnresolved: true }}
        />
      );

      expect(screen.getByText('Applied – still detected')).toBeInTheDocument();
      expect(
        screen.getByText(/This fix was applied, but the issue was still found when the file was re-audited afterwards\./)
      ).toBeInTheDocument();
    });

    it('still offers Approve/Apply/Dismiss actions alongside the warning (a human must still be able to act on it)', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, appliedButUnresolved: true }}
        />
      );

      expect(screen.getByText('Applied – still detected')).toBeInTheDocument();
      expect(screen.getByText('Approve')).toBeInTheDocument();
      expect(screen.getByText('Apply')).toBeInTheDocument();
      expect(screen.getByText('Dismiss')).toBeInTheDocument();
    });

    it('does not show the warning when appliedButUnresolved is false/absent', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      expect(screen.queryByText('Applied – still detected')).not.toBeInTheDocument();
    });
  });

  // QC brief Theme B3 (internal 2026-11-23 QC brief): a
  // requiresManualReview row whose short-alt baseline already auto-applied
  // (status 'applied') but whose long description no human has reviewed
  // yet (manualReviewCompletedAt is null) -- a distinct, still-open state
  // from a plain "Applied" row.
  describe('requiresManualReview + applied, manualReviewCompletedAt not yet set (Theme B3)', () => {
    const mockApi = api as Mocked<typeof api>;
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: 'Quadrant diagram comparing cost and value',
      extendedAlt: 'X axis: cost (low to high). Y axis: value (low to high)...',
      guidance: null,
      confidence: 0.82,
      rationale: 'because',
      model: 'gemini-flash',
      applyMode: 'apply-to-pdf',
      status: 'applied',
      requiresManualReview: true,
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    beforeEach(() => {
      mockApi.post.mockReset();
    });

    it('shows the editable long-description draft and both completion actions', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />
      );

      expect(screen.getByText('Long description (draft)')).toBeInTheDocument();
      expect(screen.getByDisplayValue(mockAiSuggestion.extendedAlt!)).toBeInTheDocument();
      expect(screen.getByText('Approve & apply long description')).toBeInTheDocument();
      expect(screen.getByText('Keep short alt')).toBeInTheDocument();
    });

    it('does not show the completion UI once manualReviewCompletedAt is set', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockAiSuggestion, manualReviewCompletedAt: '2024-01-16T00:00:00Z' }}
        />
      );

      expect(screen.queryByText('Long description (draft)')).not.toBeInTheDocument();
    });

    it('does not show the completion UI for an applied row that never required manual review', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...mockAiSuggestion, requiresManualReview: false }} />
      );

      expect(screen.queryByText('Long description (draft)')).not.toBeInTheDocument();
    });

    it('"Approve & apply long description" posts the (possibly edited) long description with manualReviewCompleted: true', async () => {
      mockApi.post.mockResolvedValue({
        data: { data: { ...mockAiSuggestion, manualReviewCompletedAt: '2024-01-16T00:00:00Z' } },
      });
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />
      );

      fireEvent.click(screen.getByText('Approve & apply long description'));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith(
          `/pdf/job-1/ai-analysis/${mockAiSuggestion.issueId}/apply`,
          { value: mockAiSuggestion.extendedAlt, manualReviewCompleted: true }
        )
      );
    });

    it('posts the operator-edited long description, not the original draft, once edited', async () => {
      mockApi.post.mockResolvedValue({
        data: { data: { ...mockAiSuggestion, manualReviewCompletedAt: '2024-01-16T00:00:00Z' } },
      });
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />
      );

      fireEvent.change(screen.getByDisplayValue(mockAiSuggestion.extendedAlt!), {
        target: { value: 'A fuller, operator-rewritten description.' },
      });
      fireEvent.click(screen.getByText('Approve & apply long description'));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith(
          `/pdf/job-1/ai-analysis/${mockAiSuggestion.issueId}/apply`,
          { value: 'A fuller, operator-rewritten description.', manualReviewCompleted: true }
        )
      );
    });

    it('"Keep short alt" posts to the keep-short-alt endpoint with no body', async () => {
      mockApi.post.mockResolvedValue({
        data: { data: { ...mockAiSuggestion, manualReviewCompletedAt: '2024-01-16T00:00:00Z' } },
      });
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />
      );

      fireEvent.click(screen.getByText('Keep short alt'));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith(`/pdf/job-1/ai-analysis/${mockAiSuggestion.issueId}/keep-short-alt`)
      );
    });
  });

  describe('Permanently-failed AI suggestion (Apply Failure Report, status: "failed")', () => {
    const mockAiSuggestion: AiAnalysis = {
      id: 'ai-1',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'color-contrast-fix',
      value: null,
      guidance: null,
      confidence: 0.92,
      rationale: 'because',
      model: 'gemini',
      applyMode: 'apply-to-pdf',
      status: 'failed',
      lastErrorReason: 'Fix did not verify even after escalating to #000000 (measured ratio 1.06:1, needs 4.5:1)',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    it('shows a Failed indicator with a Retry action, but no Approve/Apply(initial)/Dismiss actions', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
    });

    it('calls the same per-issue apply endpoint when Retry is clicked', async () => {
      const mockApi = api as Mocked<typeof api>;
      mockApi.post.mockResolvedValue({ data: { data: { ...mockAiSuggestion, status: 'applied' } } });
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith(`/pdf/job-1/ai-analysis/${mockAiSuggestion.issueId}/apply`, undefined)
      );
    });

    it('disables Retry and explains why when remediationCycleInProgress is true', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={mockAiSuggestion}
          remediationCycleInProgress={true}
          remediationCycleSource="apply_all"
        />
      );

      const retryButton = screen.getByRole('button', { name: 'Retry' });
      expect(retryButton).toBeDisabled();
      expect(retryButton).toHaveAttribute('title', 'Applying fixes is still in progress.');
    });

    it('reveals lastErrorReason under a "Why did this fail?" toggle, collapsed by default', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockAiSuggestion} />);

      expect(screen.queryByText(mockAiSuggestion.lastErrorReason!)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Why did this fail?' }));

      expect(screen.getByText(mockAiSuggestion.lastErrorReason!)).toBeInTheDocument();
    });

    it('does not render the "Why did this fail?" toggle when lastErrorReason is absent (rows that failed before this field existed)', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...mockAiSuggestion, lastErrorReason: null }} />
      );

      expect(screen.getByText('Failed')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Why did this fail?' })).not.toBeInTheDocument();
    });
  });

  describe('Manual review with AI-drafted alt text (fallback Alt-Text Generator)', () => {
    const mockManualReviewSuggestion: AiAnalysis = {
      id: 'ai-2',
      jobId: 'job-1',
      issueId: 'pdf-issue-1',
      suggestionType: 'alt-text',
      value: null,
      guidance: 'This equation requires a subject matter expert to write an accurate description.',
      confidence: 0,
      rationale: 'Image classified as equation (complex)',
      model: 'gemini-flash',
      applyMode: 'guidance-only',
      requiresManualReview: true,
      status: 'pending',
      createdAt: '2024-01-15T10:00:00Z',
      updatedAt: '2024-01-15T10:00:00Z',
    };

    it('shows both copyable short and long alt text when the fallback generator produced both', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{
            ...mockManualReviewSuggestion,
            value: 'Quadratic formula showing x equals...',
            extendedAlt: 'A multi-line derivation of the quadratic formula.',
          }}
        />
      );

      expect(screen.getByText('Manual Review Required')).toBeInTheDocument();
      expect(screen.getByText('Short alt text')).toBeInTheDocument();
      expect(screen.getByText('Quadratic formula showing x equals...')).toBeInTheDocument();
      expect(screen.getByText('Long description')).toBeInTheDocument();
      expect(screen.getByText('A multi-line derivation of the quadratic formula.')).toBeInTheDocument();
    });

    it('shows only the plain guidance text, no copy blocks, when the fallback generator produced nothing (e.g. PRH gate blocked it)', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={mockManualReviewSuggestion} />);

      expect(screen.getByText('Manual Review Required')).toBeInTheDocument();
      expect(screen.getByText(mockManualReviewSuggestion.guidance!)).toBeInTheDocument();
      expect(screen.queryByText('Short alt text')).not.toBeInTheDocument();
      expect(screen.queryByText('Long description')).not.toBeInTheDocument();
    });

    it('copies the short alt text to the clipboard when its Copy button is clicked', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });

      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...mockManualReviewSuggestion, value: 'Quadratic formula showing x equals...' }}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /Copy/ }));

      await waitFor(() => expect(writeText).toHaveBeenCalledWith('Quadratic formula showing x equals...'));
      expect(await screen.findByText('Copied')).toBeInTheDocument();
    });
  });
});

// Backend #927: a suggestion with nothing to apply (the image is already
// inside tagged content) is terminal 'not-applicable', with the reason in
// lastErrorReason.
describe('IssueCard -- terminal and unknown suggestion statuses', () => {
  const base: AiAnalysis = {
    id: 'ai-na',
    jobId: 'job-1',
    issueId: 'pdf-issue-1',
    suggestionType: 'alt-text',
    value: 'A description',
    guidance: null,
    confidence: 0.92,
    rationale: 'because',
    model: 'gemini',
    applyMode: 'apply-to-pdf',
    status: 'not-applicable',
    lastErrorReason: 'Not applicable: the image is already inside tagged content (an existing Figure)',
    createdAt: '2024-01-15T10:00:00Z',
    updatedAt: '2024-01-15T10:00:00Z',
  };

  const actionButtons = ['Approve', 'Apply', 'Dismiss', 'Retry'];

  it('shows "Not applicable" with the stored reason and no Approve/Apply/Dismiss/Retry', () => {
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={base} />);

    expect(screen.getByText('Not applicable')).toBeInTheDocument();
    expect(screen.getByText(base.lastErrorReason!)).toBeInTheDocument();
    for (const name of actionButtons) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('shows "Not applicable" without a reason line when none is stored', () => {
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...base, lastErrorReason: null }} />);

    expect(screen.getByText('Not applicable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('never renders a status it does not know as pending: shown as-is, without actions', () => {
    const unknown = { ...base, status: 'some-future-status' } as unknown as AiAnalysis;
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={unknown} />);

    expect(screen.getByText('Status: some-future-status')).toBeInTheDocument();
    for (const name of actionButtons) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('still offers Approve/Apply/Dismiss for pending (control)', () => {
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...base, status: 'pending', lastErrorReason: null }} />);

    for (const name of ['Approve', 'Apply', 'Dismiss']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });
});

// Backend PR #1077: a contrast fix withheld as a possible detection false
// positive (isContrastDetectionFalsePositive) goes terminal 'not-applicable'
// with requiresManualReview set and the reason in guidance -- but the
// suggestion's own `value` (the corrected color it would have applied) is
// left over from before the hold, and must not mask that reason.
describe('IssueCard -- contrast issue held for manual review (not-applicable + requiresManualReview)', () => {
  const base: AiAnalysis = {
    id: 'ai-contrast',
    jobId: 'job-1',
    issueId: 'pdf-issue-1',
    suggestionType: 'color-contrast-fix',
    value: '#1a1a1a',
    guidance: "Ninja's colour computation says this passes; audit disagrees. Check visually. Measured #1a1a1a on #ffffff = 5.2:1, required 4.5:1.",
    confidence: 0.95,
    rationale: 'because',
    model: 'rule-based',
    applyMode: 'apply-to-pdf',
    status: 'not-applicable',
    lastErrorReason: "Ninja's colour computation says this passes; audit disagrees. Check visually. Measured #1a1a1a on #ffffff = 5.2:1, required 4.5:1.",
    requiresManualReview: true,
    manualReviewCompletedAt: null,
    createdAt: '2024-01-15T10:00:00Z',
    updatedAt: '2024-01-15T10:00:00Z',
  };

  it('shows the manual-review reason as plain text instead of the leftover corrected-color value', () => {
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={base} />);

    expect(screen.getByText(base.guidance!)).toBeInTheDocument();
    expect(screen.queryByText('#1a1a1a')).not.toBeInTheDocument();
  });

  it('does not show the reason twice (once via guidance, once via lastErrorReason)', () => {
    renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={base} />);

    expect(screen.getAllByText(base.guidance!)).toHaveLength(1);
  });

  it('falls back to the leftover value once the manual review is marked complete', () => {
    renderWithQuery(
      <IssueCard
        issue={mockPdfIssue}
        jobId="job-1"
        aiSuggestion={{ ...base, manualReviewCompletedAt: '2024-01-16T00:00:00Z' }}
      />
    );

    expect(screen.getByText('#1a1a1a')).toBeInTheDocument();
  });
});

// "Mark reviewed" (design approved 2026-12-22, backend PR ninja-backend#1109):
// records a human review decision (decision: 'resolved' | 'acknowledged' --
// exact backend casing from reviewSchema, confirmed via the PR diff) for an
// issue the backend says is reviewable (canReview), independent of whether
// it has an AI-generated suggestion to apply at all.
describe('IssueCard -- "Mark reviewed" (PDF)', () => {
  const mockApi = api as Mocked<typeof api>;

  const guidanceOnlySuggestion: AiAnalysis = {
    id: 'ai-1',
    jobId: 'job-1',
    issueId: 'pdf-issue-1',
    suggestionType: 'alt-text',
    value: null,
    guidance: 'Consider adding a caption.',
    confidence: 0.8,
    rationale: 'because',
    model: 'gemini',
    applyMode: 'guidance-only',
    status: 'pending',
    canReview: true,
    createdAt: '2024-01-15T10:00:00Z',
    updatedAt: '2024-01-15T10:00:00Z',
  };

  const manualReviewSuggestion: AiAnalysis = {
    ...guidanceOnlySuggestion,
    applyMode: 'guidance-only',
    requiresManualReview: true,
    guidance: 'Needs a subject matter expert.',
  };

  const reviewedData: AiAnalysis = {
    ...guidanceOnlySuggestion,
    reviewedAt: '2024-02-01T12:00:00Z',
    reviewedBy: 'user-1',
    reviewedByName: 'Jordan Rivera',
    reviewReason: 'Confirmed correct in Acrobat Pro.',
    reviewDecision: 'acknowledged',
  };

  beforeEach(() => {
    mockApi.post.mockReset();
    mockApi.delete.mockReset();
  });

  // Mirrors how PdfAuditResultsPage actually drives IssueCard: aiSuggestion
  // flows back in through onAiSuggestionChange, and the same card instance
  // (key={issue.id}) can be reused across a job switch.
  function ControlledReviewCard({
    initialSuggestion,
  }: {
    initialSuggestion?: AiAnalysis;
  }) {
    const [jobId, setJobId] = useState('job-1');
    const [suggestion, setSuggestion] = useState(initialSuggestion);
    return (
      <>
        <button type="button" onClick={() => setJobId('job-2')}>
          Switch job
        </button>
        <button type="button" onClick={() => setSuggestion((s) => (s ? { ...s } : s))}>
          Poke (simulate poll rerender)
        </button>
        <IssueCard
          issue={mockPdfIssue}
          jobId={jobId}
          aiSuggestion={suggestion}
          canReview={true}
          onAiSuggestionChange={setSuggestion}
        />
      </>
    );
  }

  describe('trigger visibility', () => {
    it('shows "Mark reviewed" for a guidance-only suggestion the backend says canReview', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );

      expect(screen.getByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument();
    });

    it('does not show "Mark reviewed" when canReview is false', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...guidanceOnlySuggestion, canReview: false }} canReview={false} />
      );

      expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    });

    it('shows "Mark reviewed" for an issue with no AI suggestion at all, driven purely by the caller\'s canReview prop', () => {
      renderWithQuery(<IssueCard issue={mockPdfIssue} jobId="job-1" canReview={true} />);

      expect(screen.getByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument();
    });

    it('never shows "Mark reviewed" for an EPUB issue, even if canReview is true', () => {
      renderWithQuery(<IssueCard issue={mockEpubIssue} jobId="job-1" canReview={true} />);

      expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    });

    it('hides the trigger once the issue is already reviewed', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }} canReview={true} />
      );

      expect(screen.queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    });

    it('disables the trigger while disableManualActions is true, with an explanatory title', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} disableManualActions={true} />
      );

      const trigger = screen.getByRole('button', { name: 'Mark reviewed' });
      expect(trigger).toBeDisabled();
      expect(trigger).toHaveAttribute('title', expect.stringMatching(/Auto Remediation is running/));
    });
  });

  describe('the dialog', () => {
    it('opens on click, with a labelled Decision radiogroup and a required Reason field, neither decision preselected', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));

      expect(screen.getByRole('radiogroup', { name: 'Decision' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Resolved/ })).not.toBeChecked();
      expect(screen.getByRole('radio', { name: /Acknowledged/ })).not.toBeChecked();
      expect(screen.getByLabelText(/Reason/)).toBeInTheDocument();
    });

    it('keeps Save review disabled until both a decision and a reason are given', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));

      const saveButton = screen.getByRole('button', { name: 'Save review' });
      expect(saveButton).toBeDisabled();

      // Reason alone isn't enough -- staging feedback: a preselected decision
      // used to let this through with a decision the operator never chose.
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Looks correct.' } });
      expect(saveButton).toBeDisabled();

      // Decision alone isn't enough either.
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: '' } });
      fireEvent.click(screen.getByRole('radio', { name: /Resolved/ }));
      expect(saveButton).toBeDisabled();

      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Looks correct.' } });
      expect(saveButton).not.toBeDisabled();
    });

    it('shows a visible, aria-linked error if submitted with an empty reason', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));

      const reasonField = screen.getByLabelText(/Reason/);
      fireEvent.blur(reasonField);

      const error = screen.getByText('Reason is required.');
      expect(error).toBeInTheDocument();
      expect(reasonField).toHaveAttribute('aria-invalid', 'true');
      expect(reasonField).toHaveAttribute('aria-describedby', error.id);
    });

    it('submits the selected decision and trimmed reason to the review endpoint', async () => {
      mockApi.post.mockResolvedValue({ data: { data: { ...guidanceOnlySuggestion, ...reviewedData } } });
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));

      fireEvent.click(screen.getByRole('radio', { name: /Acknowledged/ }));
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: '  Looks correct.  ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save review' }));

      await waitFor(() => {
        expect(mockApi.post).toHaveBeenCalledWith('/pdf/job-1/ai-analysis/pdf-issue-1/review', {
          decision: 'acknowledged',
          reason: 'Looks correct.',
        });
      });
    });

    it('closes the dialog and returns focus to the trigger on Cancel', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      const trigger = screen.getByRole('button', { name: 'Mark reviewed' });
      fireEvent.click(trigger);
      expect(screen.getByRole('button', { name: 'Save review' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('button', { name: 'Save review' })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  describe('reviewed-state display', () => {
    it('replaces the blue AI Guidance box with the reviewed block for a guidance-only suggestion', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
        />
      );

      expect(screen.queryByText('AI Guidance')).not.toBeInTheDocument();
      expect(screen.getByText('Acknowledged')).toBeInTheDocument();
      expect(screen.getByText('Confirmed correct in Acrobat Pro.')).toBeInTheDocument();
      expect(screen.getByText(/Jordan Rivera/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo review' })).toBeInTheDocument();
    });

    it('replaces the amber Manual Review Required box with the reviewed block', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...manualReviewSuggestion, ...reviewedData, reviewDecision: 'resolved' }}
          canReview={true}
        />
      );

      expect(screen.queryByText('Manual Review Required')).not.toBeInTheDocument();
      expect(screen.getByText('Resolved')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo review' })).toBeInTheDocument();
    });

    it('DELETEs the review endpoint when "Undo review" is clicked', async () => {
      mockApi.delete.mockResolvedValue({ data: { data: { ...guidanceOnlySuggestion, reviewedAt: null } } });
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Undo review' }));

      await waitFor(() => {
        expect(mockApi.delete).toHaveBeenCalledWith('/pdf/job-1/ai-analysis/pdf-issue-1/review');
      });
    });

    it('disables "Undo review" while disableManualActions is true', () => {
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
          disableManualActions={true}
        />
      );

      expect(screen.getByRole('button', { name: 'Undo review' })).toBeDisabled();
    });

    it('calls onAiSuggestionChange with the updated row after undoing', async () => {
      const updated = { ...guidanceOnlySuggestion, reviewedAt: null, reviewedByName: null };
      mockApi.delete.mockResolvedValue({ data: { data: updated } });
      const onAiSuggestionChange = vi.fn();
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
          onAiSuggestionChange={onAiSuggestionChange}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Undo review' }));

      await waitFor(() => expect(onAiSuggestionChange).toHaveBeenCalledWith(updated));
    });
  });

  // Backend PR #1129: Mark reviewed / Undo review are rejected with a 409
  // while Auto Mode's own cycle holds the job's lock.
  describe('Auto Mode lock-held 409 (REMEDIATION_CYCLE_LOCK_HELD)', () => {
    const lockHeldError = {
      isAxiosError: true,
      message: 'Conflict',
      response: {
        status: 409,
        data: {
          error: {
            code: 'REMEDIATION_CYCLE_LOCK_HELD',
            message: "Another remediation cycle (source: auto_mode_loop) currently holds this job's lock -- the loop cannot start yet.",
          },
        },
      },
    };

    beforeEach(() => {
      (toast.error as ReturnType<typeof vi.fn>).mockClear();
    });

    it('shows the Auto Mode message and keeps the dialog open with the typed reason kept when Mark reviewed hits the 409', async () => {
      mockApi.post.mockRejectedValue(lockHeldError);
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
      fireEvent.click(screen.getByRole('radio', { name: /Acknowledged/ }));
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Looks correct.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save review' }));

      await waitFor(() => expect(mockApi.post).toHaveBeenCalled());
      expect(toast.error).toHaveBeenCalledWith('Auto Mode is running on this job; try again when it finishes');
      expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('the loop cannot start yet'));
      // Dialog is still open, and the typed reason survived the error.
      expect(screen.getByRole('button', { name: 'Save review' })).toBeInTheDocument();
      expect(screen.getByLabelText(/Reason/)).toHaveValue('Looks correct.');
    });

    it('shows the Auto Mode message when Undo review hits the 409, and leaves the reviewed state as-is', async () => {
      mockApi.delete.mockRejectedValue(lockHeldError);
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Undo review' }));

      await waitFor(() => expect(mockApi.delete).toHaveBeenCalled());
      expect(toast.error).toHaveBeenCalledWith('Auto Mode is running on this job; try again when it finishes');
      // Still shown as reviewed -- the failed undo did not flip local state.
      expect(screen.getByRole('button', { name: 'Undo review' })).toBeInTheDocument();
    });
  });

  // CodeRabbit review on PR #446 -- confirmed against the merged code and
  // fixed because each meets the stop rule (hides a needed control, marks
  // the wrong issue, or breaks keyboard/screen-reader use).
  describe('keyboard activation of nested controls (CodeRabbit)', () => {
    it('opens the dialog on Enter at "Mark reviewed" without firing the card\'s own onClick', () => {
      const onClick = vi.fn();
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} onClick={onClick} />
      );

      const trigger = screen.getByRole('button', { name: 'Mark reviewed' });
      const notPrevented = fireEvent.keyDown(trigger, { key: 'Enter' });

      expect(notPrevented).toBe(true);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('activates "Undo review" on Enter without firing the card\'s own onClick', () => {
      const onClick = vi.fn();
      renderWithQuery(
        <IssueCard
          issue={mockPdfIssue}
          jobId="job-1"
          aiSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }}
          canReview={true}
          onClick={onClick}
        />
      );

      const undoButton = screen.getByRole('button', { name: 'Undo review' });
      const notPrevented = fireEvent.keyDown(undoButton, { key: 'Enter' });

      expect(notPrevented).toBe(true);
      expect(onClick).not.toHaveBeenCalled();
    });
  });

  describe('dialog accessible name (CodeRabbit)', () => {
    it('names the dialog for assistive tech via aria-labelledby on its own heading', () => {
      renderWithQuery(
        <IssueCard issue={mockPdfIssue} jobId="job-1" aiSuggestion={guidanceOnlySuggestion} canReview={true} />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));

      expect(screen.getByRole('dialog', { name: 'Mark reviewed' })).toBeInTheDocument();
    });
  });

  describe('focus restore after a mutation (CodeRabbit)', () => {
    it('moves focus to "Undo review" once a successful save replaces the trigger with the reviewed block', async () => {
      mockApi.post.mockResolvedValue({ data: { data: { ...guidanceOnlySuggestion, ...reviewedData } } });
      renderWithQuery(<ControlledReviewCard initialSuggestion={guidanceOnlySuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
      fireEvent.click(screen.getByRole('radio', { name: /Acknowledged/ }));
      fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Looks correct.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save review' }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Undo review' })).toHaveFocus();
      });
    });

    it('moves focus back to the "Mark reviewed" trigger once a successful undo restores it', async () => {
      mockApi.delete.mockResolvedValue({
        data: { data: { ...guidanceOnlySuggestion, reviewedAt: null, reviewedByName: null, reviewReason: null, reviewDecision: null } },
      });
      renderWithQuery(<ControlledReviewCard initialSuggestion={{ ...guidanceOnlySuggestion, ...reviewedData }} />);

      fireEvent.click(screen.getByRole('button', { name: 'Undo review' }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Mark reviewed' })).toHaveFocus();
      });
    });
  });

  describe('unstable callback / cross-job safety (CodeRabbit)', () => {
    it('does not steal focus from the reason textarea on an unrelated rerender (e.g. AI-analysis polling)', () => {
      renderWithQuery(<ControlledReviewCard initialSuggestion={guidanceOnlySuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
      const reasonField = screen.getByLabelText(/Reason/);
      fireEvent.change(reasonField, { target: { value: 'Still typing' } });
      reasonField.focus();
      expect(reasonField).toHaveFocus();

      fireEvent.click(screen.getByRole('button', { name: 'Poke (simulate poll rerender)' }));

      expect(reasonField).toHaveFocus();
      expect(reasonField).toHaveValue('Still typing');
    });

    it('closes the dialog if the card is reused for a different job while it is open', () => {
      renderWithQuery(<ControlledReviewCard initialSuggestion={guidanceOnlySuggestion} />);

      fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }));
      expect(screen.getByRole('button', { name: 'Save review' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Switch job' }));

      expect(screen.queryByRole('button', { name: 'Save review' })).not.toBeInTheDocument();
    });
  });
});

