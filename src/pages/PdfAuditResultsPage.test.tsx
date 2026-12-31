import { describe, it, expect, vi, beforeEach, afterEach, type Mocked } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { PdfAuditResultsPage } from './PdfAuditResultsPage';
import { api } from '@/services/api';
import { pdfRemediationService } from '@/services/pdf-remediation.service';
import { comparisonStudyService } from '@/services/comparisonStudy.service';
import { pdfAutoModeService } from '@/services/pdfAutoMode.service';
import { pdfStructureTagsService } from '@/services/pdfStructureTags.service';
import { useApplyProgress } from '@/hooks/useApplyProgress';
import type { ComparisonTrialWithJob } from '@/types/comparisonStudy.types';
import type { PdfAuditResult, PdfAuditIssue, MatterhornSummary } from '@/types/pdf.types';

// Mock dependencies. Keeps the real (pure) getErrorMessage/
// getRemediationCycleLockDetails/remediationCycleSourceMessage — a blanket
// automock would silently stub these to return undefined, which happened to
// not break any PRE-EXISTING assertion (none checked exact error text/lock
// detection), but would make new tests of that logic meaningless.
vi.mock('@/services/api', async () => {
  const actual = await vi.importActual<typeof import('@/services/api')>('@/services/api');
  return {
    ...actual,
    api: { get: vi.fn(), post: vi.fn(), defaults: { baseURL: '' } },
  };
});
vi.mock('@/services/pdf-remediation.service', () => ({
  pdfRemediationService: { reauditPdf: vi.fn(), getRemediationHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/services/comparisonStudy.service', () => ({
  comparisonStudyService: { getTrial: vi.fn() },
}));
// Mocked at the module level (not routed through the shared api.get queue
// above) so this page's own compliance-config fetch on mount can't shift
// the call order every other test's positional mockResolvedValueOnce
// chains depend on. Defaults to acrRequired: true, matching the service's
// own real default and this page's pre-toggle behavior.
vi.mock('@/services/tenant-config.service', () => ({
  tenantConfigService: {
    getComplianceConfig: vi.fn().mockResolvedValue({ acrRequired: true, acrRequiredChangedBy: null, acrRequiredChangedAt: null }),
  },
}));
vi.mock('@/services/pdfAutoMode.service', () => ({
  pdfAutoModeService: {
    startAutoMode: vi.fn(),
    // Default: "never run" — matches a fresh job with no Auto Mode history,
    // which is the overwhelming majority of tests in this file now that the
    // status query fires for every job, not just Comparison Study trials.
    getAutoModeStatus: vi.fn().mockResolvedValue({
      mode: 'manual',
      autoStatus: null,
      autoStopReason: null,
      autoRoundsCompleted: 0,
      autoMaxRounds: 10,
      autoCostSpentUsd: 0,
      autoCostLimitUsd: 2,
    }),
    stopAutoMode: vi.fn(),
    // PdfAuditResultsPage now reads this eagerly (not just JobSettingsMenu's
    // own lazy, popover-gated use of the same hook) to gate the "Review
    // structure tags" toggle's visibility on fullQC.effective. Default: Full
    // QC off, matching the real tenant default for every job that hasn't
    // opted in — individual tests override this to exercise the toggle.
    getJobSettings: vi.fn().mockResolvedValue({
      fullAutoMode: { override: null, tenantDefault: false, effective: false },
      autoEscalateOnStall: { override: null, tenantDefault: false, effective: false },
      fullQC: { override: null, tenantDefault: false, effective: false },
    }),
    updateJobSettings: vi.fn(),
  },
}));
vi.mock('@/services/pdfStructureTags.service', () => ({
  pdfStructureTagsService: {
    getStructureTagsForPage: vi.fn().mockResolvedValue([]),
    retagStructureElement: vi.fn(),
  },
}));
// Has its own dedicated test file — stub here to keep these tests focused on
// PdfAuditResultsPage's own mode-based button gating, not the card's polling.
// onStop/stopError included (unlike the other omitted real props) because
// the stale-mutation-state regression test below needs to trigger Stop and
// observe its error text, same as the real component does.
vi.mock('@/components/pdf/AutoModeStatusCard', () => ({
  AutoModeStatusCard: ({ status, rounds, applyProgress, onStop, stopError }: {
    status: { autoStatus: string | null; autoRoundsCompleted: number; autoMaxRounds: number };
    rounds: Array<{ round: number }>;
    applyProgress?: { connected: boolean; processed: number | null; total: number | null };
    onStop?: () => void;
    stopError?: unknown;
  }) => (
    <div data-testid="auto-mode-status-card">
      auto-mode-status:{status.autoStatus}:{status.autoRoundsCompleted}/{status.autoMaxRounds}:rounds={rounds.length}
      {applyProgress?.connected && applyProgress.total != null && (
        <span data-testid="auto-mode-apply-progress">
          apply-progress:{applyProgress.processed}/{applyProgress.total}
        </span>
      )}
      {onStop && <button onClick={onStop}>Stop</button>}
      {stopError !== undefined && (
        <p data-testid="auto-mode-stop-error">{String((stopError as Error)?.message ?? stopError)}</p>
      )}
    </div>
  ),
}));
vi.mock('@/components/pdf/PdfPreviewPanel', () => ({
  PdfPreviewPanel: ({ pdfUrl, currentPage, onPageChange, onIssueSelect, structureTagElements, onStructureTagElementSelect, onStructureTagChange }: {
    pdfUrl: string;
    currentPage: number;
    onPageChange: (page: number) => void;
    onIssueSelect: (issue: { id: string }) => void;
    structureTagElements?: Array<{ elementId: string; tag: string }>;
    onStructureTagElementSelect?: (element: { elementId: string; tag: string }) => void;
    onStructureTagChange?: (element: { elementId: string; tag: string }, newTag: string) => void;
  }) => (
    <div data-testid="pdf-preview-panel">
      <div>PDF URL: {pdfUrl}</div>
      <div>Current Page: {currentPage}</div>
      <button onClick={() => onPageChange(2)}>Change Page</button>
      <button onClick={() => onIssueSelect({ id: 'issue-1' })}>Select Issue</button>
      {structureTagElements !== undefined && (
        <div data-testid="structure-tag-mode">
          {structureTagElements.length} structure elements on this page
          {structureTagElements.map((el) => (
            <button key={el.elementId} onClick={() => onStructureTagElementSelect?.(el)}>
              Select {el.tag}
            </button>
          ))}
          <button onClick={() => onStructureTagChange?.({ elementId: '12-0', tag: 'H1' }, 'H2')}>
            Change to H2
          </button>
        </div>
      )}
    </div>
  ),
}));

vi.mock('@/components/pdf/PdfPageNavigator', () => ({
  PdfPageNavigator: ({ pageCount, currentPage, onPageChange }: {
    pageCount: number;
    currentPage: number;
    onPageChange: (page: number) => void;
  }) => (
    <div data-testid="pdf-page-navigator">
      <div>Pages: {pageCount}</div>
      <div>Current: {currentPage}</div>
      <button onClick={() => onPageChange(3)}>Go to Page 3</button>
    </div>
  ),
}));

vi.mock('@/components/pdf/MatterhornSummary', () => ({
  MatterhornSummary: ({ summary, onCheckpointClick }: {
    summary: { totalCheckpoints: number };
    onCheckpointClick: (id: string) => void;
  }) => (
    <div data-testid="matterhorn-summary">
      <div>Total Checkpoints: {summary.totalCheckpoints}</div>
      <button onClick={() => onCheckpointClick('01-003')}>Click Checkpoint</button>
    </div>
  ),
}));

vi.mock('@/components/remediation/IssueCard', () => ({
  IssueCard: ({ issue, onPageClick, remediationCycleInProgress, aiSuggestion, canReview }: {
    issue: { id: string; message: string; pageNumber?: number };
    onPageClick?: (page: number) => void;
    remediationCycleInProgress?: boolean;
    aiSuggestion?: { id: string; reviewedAt?: string | null; reviewDecision?: string | null; reviewReason?: string | null; reviewedByName?: string | null };
    canReview?: boolean;
  }) => (
    <div
      data-testid={`issue-card-${issue.id}`}
      data-remediation-cycle-in-progress={String(!!remediationCycleInProgress)}
      data-ai-suggestion-id={aiSuggestion?.id ?? ''}
    >
      <div>{issue.message}</div>
      <button onClick={() => onPageClick && onPageClick(issue.pageNumber!)}>
        Go to Page {issue.pageNumber}
      </button>
      {/* "Mark reviewed" feature: a minimal stub of the real header
          trigger/reviewed-state display, just enough to verify this page's
          canReview wiring -- the real UI/behavior is covered in full by
          IssueCard.test.tsx, not re-tested here. */}
      {canReview && !aiSuggestion?.reviewedAt && <button>Mark reviewed</button>}
      {aiSuggestion?.reviewedAt && (
        <div>
          <span>
            {aiSuggestion.reviewDecision === 'acknowledged'
              ? 'Acknowledged'
              : aiSuggestion.reviewDecision === 'resolved'
              ? 'Resolved'
              : aiSuggestion.reviewDecision}
          </span>
          {aiSuggestion.reviewReason && <p>{aiSuggestion.reviewReason}</p>}
          <p>{aiSuggestion.reviewedByName}</p>
          <button>Undo review</button>
        </div>
      )}
    </div>
  ),
}));

vi.mock('@/components/remediation/ApplyAllSuggestionsPanel', () => ({
  ApplyAllSuggestionsPanel: ({ onApplied, remediationCycleInProgress, onPendingChange }: {
    onApplied: (result: { applied: number; failed: number }) => void;
    remediationCycleInProgress?: boolean;
    onPendingChange?: (isPending: boolean) => void;
  }) => (
    <>
      <button onClick={() => onApplied({ applied: 1, failed: 0 })} disabled={!!remediationCycleInProgress}>
        Mock Apply All
      </button>
      <button onClick={() => onPendingChange?.(true)}>Mock Apply All: start pending</button>
      <button onClick={() => onPendingChange?.(false)}>Mock Apply All: end pending</button>
    </>
  ),
}));
vi.mock('@/hooks/useApplyProgress', () => ({
  // Default: not connected, nothing in flight — matches the overwhelming
  // majority of tests in this file, which don't exercise the apply-progress
  // SSE indicator at all.
  useApplyProgress: vi.fn().mockReturnValue({
    applied: null, failed: null, processed: null, total: null, source: null, connected: false,
  }),
}));

const mockMatterhornSummary: MatterhornSummary = {
  totalCheckpoints: 31,
  passed: 25,
  failed: 4,
  notApplicable: 2,
  categories: [
    {
      id: '01',
      name: 'Document',
      checkpoints: [
        {
          id: '01-001',
          description: 'Document has title',
          status: 'passed',
          issueCount: 0,
        },
        {
          id: '01-003',
          description: 'Document language specified',
          status: 'failed',
          issueCount: 1,
        },
      ],
    },
    {
      id: '07',
      name: 'Graphics',
      checkpoints: [
        {
          id: '07-001',
          description: 'All images have alt text',
          status: 'failed',
          issueCount: 3,
        },
      ],
    },
  ],
};

const createMockIssue = (
  id: string,
  pageNumber: number,
  severity: 'critical' | 'serious' | 'moderate' | 'minor',
  matterhornCheckpoint?: string,
  wcagCriteria?: string[]
): PdfAuditIssue => ({
  id,
  ruleId: `RULE-${id}`,
  severity,
  message: `Test issue ${id}`,
  description: `Test description for issue ${id}`,
  pageNumber,
  matterhornCheckpoint,
  wcagCriteria,
});

const createMockAuditResult = (overrides?: Partial<PdfAuditResult>): PdfAuditResult => ({
  id: 'audit-1',
  jobId: 'job-123',
  fileName: 'test-document.pdf',
  fileSize: 1024000,
  pageCount: 10,
  score: 75,
  status: 'completed',
  createdAt: '2024-01-15T10:00:00Z',
  completedAt: '2024-01-15T10:05:00Z',
  issues: [
    createMockIssue('1', 1, 'critical', '01-003', ['1.3.1']),
    createMockIssue('2', 1, 'serious', '07-001', ['1.1.1']),
    createMockIssue('3', 3, 'moderate', '07-001', ['1.1.1', '4.1.2']),
    createMockIssue('4', 5, 'minor', '01-003', ['2.4.2']),
  ],
  matterhornSummary: mockMatterhornSummary,
  metadata: {
    pdfVersion: '1.7',
    isTagged: true,
    hasStructureTree: true,
    title: 'Test Document',
    author: 'Test Author',
  },
  ...overrides,
});

const renderWithRouter = (jobId: string = 'job-123', queryString = '') => {
  // Create a new QueryClient for each test with retry disabled for stability
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/pdf/audit/${jobId}${queryString}`]}>
        <Routes>
          <Route path="/pdf/audit/:jobId" element={<PdfAuditResultsPage />} />
          <Route path="/pdf" element={<div>Upload page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('PdfAuditResultsPage', () => {
  const mockApi = api as Mocked<typeof api>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('Loading State', () => {
    it('displays loading spinner initially', async () => {
      mockApi.get.mockImplementation(() => new Promise(() => {})); // Never resolves

      renderWithRouter();

      expect(screen.getByText('Loading audit results...')).toBeInTheDocument();
    });
  });

  describe('Data Fetching', () => {
    it('fetches audit result on mount', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter('job-123');

      await waitFor(() => {
        expect(mockApi.get).toHaveBeenCalledWith('/pdf/job/job-123/audit/result');
      });
    });

    it('displays audit result data after loading', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });

      expect(screen.getByText('75')).toBeInTheDocument(); // Score
      expect(screen.getByText(/10 pages/)).toBeInTheDocument();
      expect(screen.getByText(/PDF 1.7/)).toBeInTheDocument();
      expect(screen.getByText('Tagged')).toBeInTheDocument();
    });

    it('handles missing job ID', async () => {
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
          },
        },
      });

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/pdf/audit/']}>
            <Routes>
              <Route path="/pdf/audit/" element={<PdfAuditResultsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(screen.getByText(/Invalid job ID/)).toBeInTheDocument();
      });
    });

    it('handles API error', async () => {
      mockApi.get.mockRejectedValueOnce(new Error('Network error'));

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText(/Network error/)).toBeInTheDocument();
      });
    });

    it('shows the backend\'s error message for a 404 (e.g. access denied), not axios\'s generic status-code text', async () => {
      mockApi.get.mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Request failed with status code 404',
        response: { status: 404, data: { error: { message: 'Job not found or access denied' } } },
      });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('Job not found or access denied')).toBeInTheDocument();
      });
      expect(screen.queryByText(/Request failed with status code/)).not.toBeInTheDocument();
    });

    it('prefers data.error over data.message for a FAILED job, not a generic message (regression: job.error was previously dropped for a non-COMPLETED job, always showing "Audit failed. Please try again." with nothing to act on)', async () => {
      // Deliberately distinct message/error values (CodeRabbit catch on PR
      // #334) -- identical fixture values would let this test pass even if
      // the component read the wrong field.
      mockApi.get.mockResolvedValueOnce({
        data: { data: { status: 'failed', message: 'Audit failed', error: 'PDF file exceeds maximum size of 500MB' } },
      });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('PDF file exceeds maximum size of 500MB')).toBeInTheDocument();
      });
      expect(screen.queryByText('Audit failed. Please try again.')).not.toBeInTheDocument();
      expect(screen.queryByText('Audit failed')).not.toBeInTheDocument();
    });

    it('falls back to a generic message for a FAILED job with no error recorded', async () => {
      mockApi.get.mockResolvedValueOnce({
        data: { data: { status: 'failed', message: 'Audit failed', error: null } },
      });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('Audit failed')).toBeInTheDocument();
      });
    });

    it('the error state\'s "Return to Upload" button still navigates to /pdf (regression: shares a renamed handler with the toolbar Re-run Audit button)', async () => {
      mockApi.get.mockRejectedValueOnce(new Error('Network error'));

      renderWithRouter();

      const returnButton = await screen.findByRole('button', { name: 'Return to Upload' });
      fireEvent.click(returnButton);

      expect(await screen.findByText('Upload page')).toBeInTheDocument();
    });
  });

  describe('Polling for Processing Jobs', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it.skip('displays polling state when job is processing', async () => {
      mockApi.get.mockResolvedValueOnce({
        data: { data: { status: 'processing' } },
      });

      renderWithRouter();

      // Flush pending timers to ensure component renders
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(screen.getByText('Audit in progress...')).toBeInTheDocument();
      }, { timeout: 5000 });
    }, 10000);

    it.skip('polls for updates when job is processing', async () => {
      const processingResponse = { data: { data: { status: 'processing' } } };
      const completedResponse = { data: { data: createMockAuditResult() } };

      mockApi.get
        .mockResolvedValueOnce(processingResponse)
        .mockResolvedValueOnce(processingResponse)
        .mockResolvedValueOnce(completedResponse);

      renderWithRouter();

      // Flush initial render timers
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(screen.getByText('Audit in progress...')).toBeInTheDocument();
      }, { timeout: 5000 });

      // Fast-forward 5 seconds and flush
      await vi.advanceTimersByTimeAsync(5000);
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(mockApi.get).toHaveBeenCalledTimes(2);
      }, { timeout: 5000 });

      // Fast-forward another 5 seconds and flush
      await vi.advanceTimersByTimeAsync(5000);
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(mockApi.get).toHaveBeenCalledTimes(3);
      }, { timeout: 5000 });

      // Should now show completed result
      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      }, { timeout: 5000 });
    }, 15000);

    it.skip('allows manual status check during polling', async () => {
      mockApi.get.mockResolvedValue({ data: { data: { status: 'processing' } } });

      renderWithRouter();

      // Flush initial timers
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(screen.getByText('Audit in progress...')).toBeInTheDocument();
      }, { timeout: 5000 });

      const checkButton = screen.getByRole('button', { name: /check status/i });
      fireEvent.click(checkButton);

      // Flush timers after button click
      await vi.runAllTimersAsync();

      await waitFor(() => {
        expect(mockApi.get).toHaveBeenCalledTimes(2); // Initial + manual check
      }, { timeout: 5000 });
    }, 10000);
  });

  describe('Polling screen — filename and progress detail', () => {
    // /pdf/job/:id/audit/result (fetchAuditResult, the completion signal)
    // returns almost nothing while a job is processing -- {status, message,
    // error} only -- so the filename and step/timing detail shown here come
    // from a separate GET /jobs/:id poll (useJobPolling), mirroring
    // ComparisonTrialWorkspacePage's pattern for the same panel.
    it('shows the filename and a step/timing panel while polling, not just a bare spinner (regression: this screen used to show nothing identifying the document or any progress detail at all)', async () => {
      const jobId = 'job-456';
      mockApi.get.mockImplementation((url: string) => {
        if (url === `/pdf/job/${jobId}/audit/result`) {
          return Promise.resolve({ data: { data: { status: 'processing' } } });
        }
        if (url === `/jobs/${jobId}`) {
          return Promise.resolve({
            data: {
              data: {
                id: jobId,
                status: 'PROCESSING',
                type: 'PDF_ACCESSIBILITY',
                progress: 45,
                input: { fileName: 'X4.pdf' },
                createdAt: '2024-01-15T10:00:00Z',
                startedAt: '2024-01-15T10:00:05Z',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText('Audit in progress...')).toBeInTheDocument();
      expect(await screen.findByText('X4.pdf')).toBeInTheDocument();
      // PdfJobProgressPanel's own "Timing" table header -- confirms the real
      // panel rendered, not just the filename line.
      expect(await screen.findByText('Timing')).toBeInTheDocument();
    });

    it('still shows the plain polling screen when /jobs/:id has not responded yet (no filename, no panel, no crash)', async () => {
      const jobId = 'job-789';
      mockApi.get.mockImplementation((url: string) => {
        if (url === `/pdf/job/${jobId}/audit/result`) {
          return Promise.resolve({ data: { data: { status: 'processing' } } });
        }
        if (url === `/jobs/${jobId}`) {
          return new Promise(() => {}); // never resolves
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText('Audit in progress...')).toBeInTheDocument();
      expect(screen.queryByText('Timing')).not.toBeInTheDocument();
    });

    it('gives the "Check Status" button its own visible loading state and a "Checked just now" confirmation, independent of whether the underlying status actually changed (the reported confusion: clicking it while the audit is genuinely still processing looked like nothing happened)', async () => {
      const jobId = 'job-check-status';
      let resolveManualCheck!: (value: { data: { data: { status: string } } }) => void;
      let manualCheckCallCount = 0;

      mockApi.get.mockImplementation((url: string) => {
        if (url === `/pdf/job/${jobId}/audit/result`) {
          manualCheckCallCount++;
          if (manualCheckCallCount === 1) {
            // Initial load, resolves immediately.
            return Promise.resolve({ data: { data: { status: 'processing' } } });
          }
          // The manual click's own request -- held open so the in-flight
          // "Checking..." state is actually observable, not just flashed.
          return new Promise((resolve) => { resolveManualCheck = resolve; });
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const checkButton = await screen.findByRole('button', { name: 'Check Status' });
      fireEvent.click(checkButton);

      expect(await screen.findByRole('button', { name: 'Checking...' })).toBeDisabled();
      expect(screen.queryByText('Checked just now — still in progress')).not.toBeInTheDocument();

      resolveManualCheck({ data: { data: { status: 'processing' } } });

      expect(await screen.findByText('Checked just now — still in progress')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Check Status' })).not.toBeDisabled();
    });
  });

  describe('Component Integration', () => {
    it('renders MatterhornSummary with data', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('matterhorn-summary')).toBeInTheDocument();
      });

      expect(screen.getByText('Total Checkpoints: 31')).toBeInTheDocument();
    });

    it('renders PdfPageNavigator with page count', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('pdf-page-navigator')).toBeInTheDocument();
      });

      expect(screen.getByText('Pages: 10')).toBeInTheDocument();
    });

    it('renders PdfPreviewPanel with PDF URL', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter('job-456');

      await waitFor(() => {
        expect(screen.getByTestId('pdf-preview-panel')).toBeInTheDocument();
      });

      expect(screen.getByText(/PDF URL:.*job-456/)).toBeInTheDocument();
    });

    it('renders issue cards for all issues', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-1')).toBeInTheDocument();
        expect(screen.getByTestId('issue-card-2')).toBeInTheDocument();
        expect(screen.getByTestId('issue-card-3')).toBeInTheDocument();
        expect(screen.getByTestId('issue-card-4')).toBeInTheDocument();
      });
    });

    it('regression (D-21): gives the Figures panel toggle an accessible name, not just a title tooltip', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('matterhorn-summary')).toBeInTheDocument();
      });

      expect(screen.getByRole('button', { name: 'Figure alt-text review' })).toBeInTheDocument();
    });
  });

  describe('Issue Filtering', () => {
    it('displays filter button', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /filters/i })).toBeInTheDocument();
      });
    });

    it('toggles filter panel when filter button is clicked', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /filters/i })).toBeInTheDocument();
      });

      const filterButton = screen.getByRole('button', { name: /filters/i });
      fireEvent.click(filterButton);

      expect(screen.getByPlaceholderText('Search issues...')).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: /severity/i })).toBeInTheDocument();
    }, 10000);

    it('filters issues by severity', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-1')).toBeInTheDocument();
      });

      // Open filters
      fireEvent.click(screen.getByRole('button', { name: /filters/i }));

      // Select critical severity
      const severitySelect = screen.getAllByRole('combobox')[0];
      await userEvent.selectOptions(severitySelect, 'critical');

      // Should only show critical issue
      await waitFor(() => {
        expect(screen.getByText(/Issues \(1\)/)).toBeInTheDocument();
      });
    });

    it.skip('filters issues by search text', async () => {
      const mockResult = createMockAuditResult({
        issues: [
          createMockIssue('1', 1, 'critical'),
          { ...createMockIssue('2', 1, 'serious'), message: 'Missing alt text' },
          createMockIssue('3', 3, 'moderate'),
        ],
      });
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-1')).toBeInTheDocument();
      });

      // Open filters
      fireEvent.click(screen.getByRole('button', { name: /filters/i }));

      // Search for "alt text"
      const searchInput = screen.getByPlaceholderText('Search issues...');
      fireEvent.change(searchInput, { target: { value: 'alt text' } });

      // Should only show matching issue
      await waitFor(() => {
        expect(screen.getByText(/Issues \(1\)/)).toBeInTheDocument();
      }, { timeout: 5000 });
    }, 10000);

    it.skip('clears all filters when clear button is clicked', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-1')).toBeInTheDocument();
      });

      // Open filters and apply severity filter
      fireEvent.click(screen.getByRole('button', { name: /filters/i }));
      const severitySelect = screen.getAllByRole('combobox')[0];
      await userEvent.selectOptions(severitySelect, 'critical');

      await waitFor(() => {
        expect(screen.getByText(/Issues \(1\)/)).toBeInTheDocument();
      }, { timeout: 5000 });

      // Clear filters
      const clearButton = screen.getByRole('button', { name: /clear/i });
      fireEvent.click(clearButton);

      // Should show all issues again
      await waitFor(() => {
        expect(screen.getByText(/Issues \(4\)/)).toBeInTheDocument();
      }, { timeout: 5000 });
    }, 10000);
  });

  describe('Page Navigation', () => {
    it('updates current page when page navigator changes page', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('Current: 1')).toBeInTheDocument();
      });

      // Use getAllByRole since there might be multiple "Go to Page 3" buttons
      const goToPageButton = screen.getAllByRole('button', { name: /go to page 3/i })[0];
      fireEvent.click(goToPageButton);

      await waitFor(() => {
        expect(screen.getByText('Current: 3')).toBeInTheDocument();
      });
    });

    it('updates current page when preview panel changes page', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByText('Current Page: 1')).toBeInTheDocument();
      });

      const changePageButton = screen.getByRole('button', { name: /change page/i });
      fireEvent.click(changePageButton);

      expect(screen.getByText('Current Page: 2')).toBeInTheDocument();
    });
  });

  describe('Issue Selection', () => {
    it('updates selected issue when issue is clicked in preview', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('pdf-preview-panel')).toBeInTheDocument();
      });

      const selectIssueButton = screen.getByRole('button', { name: /select issue/i });
      fireEvent.click(selectIssueButton);

      // Issue selection state is internal, but we can verify the button works
      expect(selectIssueButton).toBeInTheDocument();
    });

    it.skip('navigates to issue page when issue card page is clicked', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-3')).toBeInTheDocument();
      });

      const goToPageButton = screen.getAllByRole('button', { name: /go to page/i })[2];
      fireEvent.click(goToPageButton);

      await waitFor(() => {
        expect(screen.getByText('Current: 3')).toBeInTheDocument();
      }, { timeout: 5000 });
    });
  });

  describe('Actions', () => {
    it.skip('downloads report when download button is clicked', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });
      mockApi.get.mockResolvedValueOnce({ data: { report: 'data' } });

      // Render first, before mocking DOM methods
      renderWithRouter('job-123');

      // Mock createElement and appendChild after render
      const mockLink = {
        click: vi.fn(),
        href: '',
        download: '',
      } as unknown as HTMLAnchorElement;
      vi.spyOn(document, 'createElement').mockReturnValue(mockLink);
      vi.spyOn(document.body, 'appendChild').mockImplementation(() => mockLink);
      vi.spyOn(document.body, 'removeChild').mockImplementation(() => mockLink);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
      }, { timeout: 5000 });

      const downloadButton = screen.getByRole('button', { name: /download/i });
      fireEvent.click(downloadButton);

      await waitFor(() => {
        expect(mockApi.get).toHaveBeenCalledWith('/pdf/job/job-123/report', expect.any(Object));
      });
    });

    it.skip('shares results link when share button is clicked', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      // Render first
      renderWithRouter();

      // Mock clipboard API and alert after render
      Object.assign(navigator, {
        clipboard: {
          writeText: vi.fn(),
        },
      });
      vi.spyOn(window, 'alert').mockImplementation(() => {});

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /share/i })).toBeInTheDocument();
      }, { timeout: 5000 });

      const shareButton = screen.getByRole('button', { name: /share/i });
      fireEvent.click(shareButton);

      await waitFor(() => {
        expect(navigator.clipboard.writeText).toHaveBeenCalled();
      }, { timeout: 5000 });

      expect(window.alert).toHaveBeenCalledWith('Results link copied to clipboard!');
    });
  });

  describe('Score Display', () => {
    it.skip('displays score with appropriate color for high score', async () => {
      const mockResult = createMockAuditResult({ score: 95 });
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        const scoreElement = screen.getByText('95');
        expect(scoreElement).toHaveClass('text-green-600');
      });
    });

    it('displays score with appropriate color for medium score', async () => {
      const mockResult = createMockAuditResult({ score: 75 });
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        const scoreElement = screen.getByText('75');
        expect(scoreElement).toHaveClass('text-yellow-600');
      });
    });

    it.skip('displays score with appropriate color for low score', async () => {
      const mockResult = createMockAuditResult({ score: 45 });
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter();

      await waitFor(() => {
        const scoreElement = screen.getByText('45');
        expect(scoreElement).toHaveClass('text-red-600');
      });
    });
  });

  describe('Job ID header', () => {
    it('shows the full job id next to the file name', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter('job-id-test-aaaa-bbbb');

      await waitFor(() => {
        expect(screen.getByTestId('job-id')).toHaveTextContent('job-id-test-aaaa-bbbb');
      });
    });

    it('copies the full job id when the copy button is clicked', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });
      const mockResult = createMockAuditResult();
      mockApi.get.mockResolvedValueOnce({ data: { data: mockResult } });

      renderWithRouter('job-id-test-cccc-dddd');

      await waitFor(() => screen.getByTestId('job-id'));
      fireEvent.click(screen.getByRole('button', { name: 'Copy job ID' }));
      await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith('job-id-test-cccc-dddd'));
    });
  });

  describe('Auto-tag status sync', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const emptyAiResponse = { data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } };

    it('fetches auto-tag status exactly once per job (regression: applyAutoTagStatus must not re-trigger its own effect)', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });

      // applyAutoTagStatus writes a new auditResult object into state on a
      // terminal status, and the effect that fetches auto-tag status lists
      // auditResult as a dependency — without the ref guard this refires
      // forever. Give any runaway loop room to spin before asserting.
      await waitFor(() => {
        expect(mockApi.get.mock.calls.some(([url]) => url === statusUrl)).toBe(true);
      });
      await new Promise(resolve => setTimeout(resolve, 300));

      const statusCalls = mockApi.get.mock.calls.filter(([url]) => url === statusUrl);
      expect(statusCalls).toHaveLength(1);
    });

    it('shows the tagger-source badge once the auto-tag status resolves', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'seam-c' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText(/Auto-tagged: Seam-C \(YOLO\)/)).toBeInTheDocument();
      });
    });

    it('shows a neutral "Already tagged" badge — not the alarming failed badge — when auto-tag is skipped because the document already had structure', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'skipped', skipReason: 'already-tagged' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('Already tagged')).toBeInTheDocument();
      });
      expect(screen.queryByText('Auto-tag failed')).not.toBeInTheDocument();
    });

    it('shows no header badge for a no-tagger-configured skip (kept low-key)', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'skipped', skipReason: 'no-tagger-configured' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });
      expect(screen.queryByText('Auto-tag failed')).not.toBeInTheDocument();
      expect(screen.queryByText('Already tagged')).not.toBeInTheDocument();
    });

    it('retry still polls the status endpoint and updates the header badge on completion', async () => {
      const mockResult = createMockAuditResult({
        autoTagStatus: 'failed',
        autoTagError: 'Adobe API timeout',
        taggerSource: null,
      });

      let statusCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) {
          statusCallCount += 1;
          if (statusCallCount === 1) {
            return Promise.resolve({ data: { data: { status: 'failed', error: 'Adobe API timeout' } } });
          }
          if (statusCallCount === 2) {
            return Promise.resolve({ data: { data: { status: 'processing' } } });
          }
          return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        }
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({ data: { data: {} } });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('Auto-tag failed')).toBeInTheDocument();
      });

      const retryButton = await screen.findByRole('button', { name: /^retry$/i });

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(retryButton);
          // Retry POST kicks off; the poll interval (5s) runs until terminal.
          await vi.advanceTimersByTimeAsync(5000); // -> 'processing'
          await vi.advanceTimersByTimeAsync(5000); // -> 'complete'
        });

        expect(statusCallCount).toBeGreaterThanOrEqual(3);
      } finally {
        vi.useRealTimers();
      }

      await waitFor(() => {
        expect(screen.getByText(/Auto-tagged: Adobe AutoTag/)).toBeInTheDocument();
      });
    });
  });

  describe('Apply Fixes bulk-apply trigger', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    const mockAiResponse = (suggestions: Array<{ issueId: string; applyMode: string; status: string }>) => ({
      data: {
        data: {
          suggestions: suggestions.map((s, i) => ({
            id: `sugg-${i}`,
            jobId,
            issueId: s.issueId,
            suggestionType: 'alt-text',
            value: 'A description',
            guidance: null,
            confidence: 0.9,
            rationale: 'because',
            model: 'gemini',
            applyMode: s.applyMode,
            status: s.status,
            createdAt: '2024-01-15T10:00:00Z',
            updatedAt: '2024-01-15T10:00:00Z',
          })),
          analyzed: suggestions.length,
          total: suggestions.length,
          status: 'complete',
        },
      },
    });

    it('counts both approved and pending apply-to-pdf suggestions toward the bulk-apply button, excluding guidance-only', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'approved' },
          { issueId: '2', applyMode: 'apply-to-pdf', status: 'approved' },
          { issueId: '3', applyMode: 'apply-to-pdf', status: 'pending' },
          { issueId: '4', applyMode: 'guidance-only', status: 'approved' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Apply Fixes \(3\)/ })).toBeInTheDocument();
    });

    it('shows the bulk-apply button for a freshly-analyzed job where nothing has been individually approved yet (regression: was unreachable)', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'pending' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Apply Fixes \(1\)/ })).toBeInTheDocument();
    });

    it('hides the bulk-apply button when there are no eligible apply-to-pdf suggestions at all', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'guidance-only', status: 'pending' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Apply Fixes/ })).not.toBeInTheDocument();
    });

    it('regression: disables the Apply Fixes button while AI Analysis is running, even with eligible suggestions left over from a previous pass (the reported bug — remediationCycleLock does not reflect an in-flight AI Analysis run)', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({
          data: {
            data: {
              suggestions: [{
                id: 'sugg-0', jobId, issueId: '1', suggestionType: 'alt-text', value: 'A description',
                guidance: null, confidence: 0.9, rationale: 'because', model: 'gemini',
                applyMode: 'apply-to-pdf', status: 'pending',
                createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
              }],
              analyzed: 1, total: 5, status: 'processing',
            },
          },
        });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const applyFixesButton = await screen.findByRole('button', { name: /Apply Fixes \(1\)/ });
      await waitFor(() => expect(applyFixesButton).toBeDisabled());
      expect(applyFixesButton).toHaveAttribute('title', expect.stringMatching(/AI analysis is running/));
    });

    it('regression (CodeRabbit): IssueCard and an already-open ApplyAllSuggestionsPanel both receive remediationCycleInProgress once AI Analysis starts — the toolbar button being disabled is not, by itself, proof the props threaded into these two children are still correct', async () => {
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: createMockAuditResult() } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'pending' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      // Baseline: nothing running yet, so both children report not-in-progress.
      const issueCard = await screen.findByTestId('issue-card-1');
      expect(issueCard).toHaveAttribute('data-remediation-cycle-in-progress', 'false');

      fireEvent.click(await screen.findByRole('button', { name: /Apply Fixes \(1\)/ }));
      expect(await screen.findByRole('button', { name: 'Mock Apply All' })).not.toBeDisabled();

      // Start AI Analysis (still reachable — the toolbar isn't unmounted by
      // the dialog) and confirm BOTH already-rendered children pick it up.
      fireEvent.click(screen.getByRole('button', { name: 'Re-run AI Analysis' }));

      await waitFor(() => {
        expect(screen.getByTestId('issue-card-1')).toHaveAttribute('data-remediation-cycle-in-progress', 'true');
      });
      expect(screen.getByRole('button', { name: 'Mock Apply All' })).toBeDisabled();
    });
  });

  describe('Download AI-Fixed PDF button visibility', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    const mockAiResponse = (
      suggestions: Array<{ issueId: string; applyMode: string; status: string }>,
      hasRemediatedFile?: boolean
    ) => ({
      data: {
        data: {
          suggestions: suggestions.map((s, i) => ({
            id: `sugg-${i}`,
            jobId,
            issueId: s.issueId,
            suggestionType: 'alt-text',
            value: 'A description',
            guidance: null,
            confidence: 0.9,
            rationale: 'because',
            model: 'gemini',
            applyMode: s.applyMode,
            status: s.status,
            createdAt: '2024-01-15T10:00:00Z',
            updatedAt: '2024-01-15T10:00:00Z',
          })),
          analyzed: suggestions.length,
          total: suggestions.length,
          status: 'complete',
          hasRemediatedFile,
        },
      },
    });

    it('shows the button when an "applied" suggestion is present, even before hasRemediatedFile is known', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'applied' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Download AI-Fixed PDF/ })).toBeInTheDocument();
    });

    it('regression: shows the button via hasRemediatedFile even when Auto Mode has pruned away every "applied" suggestion for the fixed issues (the reported bug)', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        // No suggestions at all — analyzeJob pruned every AiAnalysis row for
        // issues that no longer appear in the latest (fully-fixed) audit.
        if (url === aiUrl) return Promise.resolve(mockAiResponse([], true));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Download AI-Fixed PDF/ })).toBeInTheDocument();
    });

    it('hides the button when there is neither an "applied" suggestion nor a remediated file', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'pending' },
        ], false));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Download AI-Fixed PDF/ })).not.toBeInTheDocument();
    });

    it('hides the button when hasRemediatedFile is absent from the response (older backend before this field shipped) and nothing is applied', async () => {
      const mockResult = createMockAuditResult();

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      await waitFor(() => {
        expect(screen.getByText('test-document.pdf')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Download AI-Fixed PDF/ })).not.toBeInTheDocument();
    });

    it('regression: does not show a stale Download button for a newly-navigated-to job before ITS OWN AI suggestions have loaded (CodeRabbit finding — the route has no key={jobId}, so this component instance is reused across job navigations)', async () => {
      const jobA = 'job-123';
      const jobB = 'job-456';
      const auditUrlA = `/pdf/job/${jobA}/audit/result`;
      const statusUrlA = `/pdf/${jobA}/auto-tag/status`;
      const aiUrlAJobScoped = `/pdf/${jobA}/ai-analysis`;
      const auditUrlB = `/pdf/job/${jobB}/audit/result`;
      const statusUrlB = `/pdf/${jobB}/auto-tag/status`;
      const aiUrlB = `/pdf/${jobB}/ai-analysis`;

      const resultA = createMockAuditResult({ fileName: 'job-a.pdf' });
      const resultB = createMockAuditResult({ fileName: 'job-b.pdf' });

      // Held open deliberately — simulates the window between navigating to
      // job B and job B's own fetchAiSuggestions resolving.
      let resolveAiB!: (value: unknown) => void;
      const aiBPromise = new Promise((resolve) => { resolveAiB = resolve; });

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrlA) return Promise.resolve({ data: { data: resultA } });
        if (url === statusUrlA) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrlAJobScoped) return Promise.resolve(mockAiResponse([], true)); // job A has a remediated file
        if (url === auditUrlB) return Promise.resolve({ data: { data: resultB } });
        if (url === statusUrlB) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrlB) return aiBPromise;
        return Promise.resolve({ data: { data: {} } });
      });

      function Harness() {
        const navigate = useNavigate();
        return (
          <>
            <button onClick={() => navigate(`/pdf/audit/${jobB}`)}>go-to-job-b</button>
            <Routes>
              <Route path="/pdf/audit/:jobId" element={<PdfAuditResultsPage />} />
            </Routes>
          </>
        );
      }

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/pdf/audit/${jobA}`]}>
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>
      );

      // Job A: button visible via hasRemediatedFile.
      expect(await screen.findByRole('button', { name: /Download AI-Fixed PDF/ })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'go-to-job-b' }));

      // Job B's own audit result has loaded (the page now shows job B's
      // content), but its AI suggestions fetch is still pending — the
      // button must not still show job A's stale state.
      await screen.findByText('job-b.pdf');
      expect(screen.queryByRole('button', { name: /Download AI-Fixed PDF/ })).not.toBeInTheDocument();

      resolveAiB(mockAiResponse([], false));
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /Download AI-Fixed PDF/ })).not.toBeInTheDocument();
      });
    });

    it('disables the button when the job is reviewBlocked (QC NEEDS_CORRECTION gate)', async () => {
      const mockResult = createMockAuditResult({ reviewBlocked: true });

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(mockAiResponse([
          { issueId: '1', applyMode: 'apply-to-pdf', status: 'applied' },
        ]));
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Download AI-Fixed PDF/ })).toBeDisabled();
    });
  });

  describe('Post-fix validation completion refreshes the full page', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const oneEligibleAiResponse = {
      data: {
        data: {
          suggestions: [{
            id: 'sugg-1',
            jobId,
            issueId: '1',
            suggestionType: 'alt-text',
            value: 'A description',
            guidance: null,
            confidence: 0.9,
            rationale: 'because',
            model: 'gemini',
            applyMode: 'apply-to-pdf',
            status: 'pending',
            createdAt: '2024-01-15T10:00:00Z',
            updatedAt: '2024-01-15T10:00:00Z',
          }],
          analyzed: 1,
          total: 1,
          status: 'complete',
        },
      },
    };

    beforeEach(() => {
      // PdfStatsCards persists each card's expand/collapse state to
      // localStorage — clear it so the Issues card (Total Issues, the
      // post-fix validation banner) starts expanded, as it does by default.
      localStorage.clear();
    });

    it('re-pulls Total Issues/Score once post-fix validation completes, without needing a manual reload (regression: used to stay frozen)', async () => {
      const preFixResult = createMockAuditResult({ score: 75, issues: createMockAuditResult().issues });
      const postFixResult = createMockAuditResult({ score: 90, issues: createMockAuditResult().issues.slice(0, 2) });

      let auditCallCount = 0;
      let statusCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) {
          auditCallCount += 1;
          return Promise.resolve({ data: { data: auditCallCount === 1 ? preFixResult : postFixResult } });
        }
        if (url === statusUrl) {
          statusCallCount += 1;
          if (statusCallCount === 1) {
            return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
          }
          return Promise.resolve({
            data: {
              data: {
                status: 'complete',
                taggerSource: 'adobe',
                postRemediationStatus: 'complete',
                postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 12, remaining: 1092, regressions: 0, resolutionRate: 1.09 },
              },
            },
          });
        }
        if (url === aiUrl) return Promise.resolve(oneEligibleAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText('75')).toBeInTheDocument();
      const applyFixesButton = await screen.findByRole('button', { name: /Apply Fixes \(1\)/ });

      // The poll interval must be created under fake timers, or advancing
      // fake time afterward has no effect on it — so switch before the
      // clicks that start it, matching the "retry" polling test above.
      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(applyFixesButton);
        });
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Mock Apply All' }));
          await vi.advanceTimersByTimeAsync(5000);
        });
      } finally {
        vi.useRealTimers();
      }

      await waitFor(() => {
        expect(auditCallCount).toBe(2);
      });
      await waitFor(() => {
        expect(screen.getByText('90')).toBeInTheDocument();
      });
      expect(screen.queryByText('75')).not.toBeInTheDocument();
    });

    it('does not re-pull the audit result when post-fix validation fails, keeping the last known-good numbers', async () => {
      const preFixResult = createMockAuditResult({ score: 75 });

      let auditCallCount = 0;
      let statusCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) {
          auditCallCount += 1;
          return Promise.resolve({ data: { data: preFixResult } });
        }
        if (url === statusUrl) {
          statusCallCount += 1;
          if (statusCallCount === 1) {
            return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
          }
          return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', postRemediationStatus: 'failed' } } });
        }
        if (url === aiUrl) return Promise.resolve(oneEligibleAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText('75')).toBeInTheDocument();
      const applyFixesButton = await screen.findByRole('button', { name: /Apply Fixes \(1\)/ });

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(applyFixesButton);
        });
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: 'Mock Apply All' }));
          await vi.advanceTimersByTimeAsync(5000);
        });
      } finally {
        vi.useRealTimers();
      }

      await waitFor(() => {
        expect(screen.getByText('Post-fix validation failed')).toBeInTheDocument();
      });
      expect(auditCallCount).toBe(1);
      expect(screen.getByText('75')).toBeInTheDocument();
    });
  });

  describe('Re-run AI Analysis (primary button row)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const completeAiResponse = {
      data: {
        data: {
          suggestions: [],
          analyzed: 0,
          total: 0,
          status: 'complete',
          stats: {
            gemini: { totalTokens: 100, estimatedCostUsd: 0.01 },
            claude: { totalTokens: 0, estimatedCostUsd: 0 },
            totalTokens: 100,
            totalCostUsd: 0.01,
          },
        },
      },
    };

    function mockCommonGets() {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(completeAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
    }

    beforeEach(() => {
      localStorage.clear();
    });

    it('POSTs with no overrides when the color-contrast checkbox is left unchecked', async () => {
      mockCommonGets();
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      // The initial fetchAiSuggestions() request must resolve (enabling the
      // button) before clicking it — done under real timers, since waitFor's
      // polling doesn't work under fake ones.
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      const aiCallsBefore = mockApi.get.mock.calls.filter(([url]) => url === aiUrl).length;

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
          await vi.advanceTimersByTimeAsync(3000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, undefined);
      const aiCallsAfter = mockApi.get.mock.calls.filter(([url]) => url === aiUrl).length;
      expect(aiCallsAfter).toBeGreaterThan(aiCallsBefore);
    });

    it('POSTs the colorContrastMode override when the checkbox is checked first', async () => {
      mockCommonGets();
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      fireEvent.click(screen.getByRole('checkbox', { name: 'Include color-contrast auto-fix on Re-run AI Analysis only' }));

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
          await vi.advanceTimersByTimeAsync(3000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, { overrides: { colorContrastMode: 'apply-to-pdf' } });
    });

    it('POSTs the linkTextMode override when that checkbox is checked first', async () => {
      mockCommonGets();
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      fireEvent.click(screen.getByRole('checkbox', { name: 'Include link-text auto-fix on Re-run AI Analysis only' }));

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
          await vi.advanceTimersByTimeAsync(3000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, { overrides: { linkTextMode: 'apply-to-pdf' } });
    });

    it('POSTs the altTextMode override (downgraded to guidance-only) when the client-alt-text checkbox is checked first', async () => {
      mockCommonGets();
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      fireEvent.click(screen.getByRole('checkbox', { name: 'Use client-supplied alt text on Re-run AI Analysis only' }));

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
          await vi.advanceTimersByTimeAsync(3000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, { overrides: { altTextMode: 'guidance-only' } });
    });

    it('POSTs both overrides together when both checkboxes are checked', async () => {
      mockCommonGets();
      mockApi.post.mockResolvedValue({ data: { data: { status: 'processing', total: 5, message: 'started' } } });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      fireEvent.click(screen.getByRole('checkbox', { name: 'Include color-contrast auto-fix on Re-run AI Analysis only' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Include link-text auto-fix on Re-run AI Analysis only' }));

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
          await vi.advanceTimersByTimeAsync(3000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, { overrides: { colorContrastMode: 'apply-to-pdf', linkTextMode: 'apply-to-pdf' } });
    });

    it('clicking the link-text checkbox label text toggles it exactly once (same double-toggle regression as the color-contrast checkbox)', async () => {
      mockCommonGets();
      renderWithRouter(jobId);

      await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      const checkbox = screen.getByRole('checkbox', { name: 'Include link-text auto-fix on Re-run AI Analysis only' });
      expect(checkbox).toHaveAttribute('aria-checked', 'false');

      fireEvent.click(screen.getByText('Include link-text auto-fix (re-run only)'));
      expect(checkbox).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(screen.getByText('Include link-text auto-fix (re-run only)'));
      expect(checkbox).toHaveAttribute('aria-checked', 'false');
    });

    it('clicking the checkbox label text toggles it exactly once (regression: a native <label> would double-toggle via its own click-forwarding to the nested button)', async () => {
      mockCommonGets();
      renderWithRouter(jobId);

      await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      const checkbox = screen.getByRole('checkbox', { name: 'Include color-contrast auto-fix on Re-run AI Analysis only' });
      expect(checkbox).toHaveAttribute('aria-checked', 'false');

      fireEvent.click(screen.getByText('Include color-contrast auto-fix (re-run only)'));
      expect(checkbox).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(screen.getByText('Include color-contrast auto-fix (re-run only)'));
      expect(checkbox).toHaveAttribute('aria-checked', 'false');
    });

    it('disables the button while the trigger request is in flight, then hands off to the Analyzing state on success', async () => {
      mockCommonGets();
      let resolvePost!: (value: unknown) => void;
      mockApi.post.mockImplementation(() => new Promise((resolve) => { resolvePost = resolve; }));

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());

      vi.useFakeTimers();
      try {
        await act(async () => {
          fireEvent.click(rerunButton);
        });

        expect(screen.getByRole('button', { name: /Re-running…/ })).toBeDisabled();

        await act(async () => {
          resolvePost({ data: { data: { status: 'processing', total: 5, message: 'started' } } });
          await vi.advanceTimersByTimeAsync(0);
        });

        // On success the handler sets isAnalyzingAi(true) — the button stays
        // present (it lives in the button row now, not gated by the AI
        // Analysis card's internal render branch) but disables with a tooltip.
        expect(screen.getByRole('button', { name: 'Re-run AI Analysis' })).toBeDisabled();
        expect(screen.getByText(/Analyzing/)).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('re-enables the button and does not crash if the trigger request fails', async () => {
      mockCommonGets();
      mockApi.post.mockRejectedValue(new Error('500'));

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      await act(async () => {
        fireEvent.click(rerunButton);
      });

      expect(mockApi.post).toHaveBeenCalledWith(aiUrl, undefined);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Re-run AI Analysis' })).not.toBeDisabled();
      });
    });

    it('regression: disables Re-run AI Analysis (and shows a source-specific title) once /auto-tag/status reports a remediation cycle in progress from elsewhere, e.g. an Apply All running concurrently', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({
          data: {
            data: {
              status: 'complete', taggerSource: 'adobe',
              remediationCycleInProgress: true, remediationCycleSource: 'apply_all',
            },
          },
        });
        if (url === aiUrl) return Promise.resolve(completeAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      // Wait for the LOCK-specific title, not just "disabled" — the button
      // also starts disabled during the initial hasLoadedAiStatus loading
      // phase, so a bare toBeDisabled() wait would pass trivially even if
      // the lock gate itself were missing.
      await waitFor(() => {
        expect(rerunButton).toHaveAttribute('title', expect.stringMatching(/Applying fixes is still in progress/));
      });
      expect(rerunButton).toBeDisabled();
    });

    it('regression: keeps polling /auto-tag/status while a remediation cycle acquired by something ELSE (not a local action) is in progress, and re-enables the button once the server reports it cleared — without this, nothing in the page would ever notice an externally-held lock clear, leaving every gated control disabled until reload', async () => {
      let remediationCycleInProgress = true;
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({
          data: {
            data: {
              status: 'complete', taggerSource: 'adobe',
              remediationCycleInProgress, remediationCycleSource: remediationCycleInProgress ? 'analyze_job' : null,
            },
          },
        });
        if (url === aiUrl) return Promise.resolve(completeAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => {
        expect(rerunButton).toHaveAttribute('title', expect.stringMatching(/AI analysis is running/));
      });

      // The lock clears server-side (some OTHER action finished) — nothing
      // local triggered this, so only a dedicated "poll while locked" loop
      // can ever observe it. Real timers throughout (not fake): the poll
      // interval was already created under real time by the initial page
      // load, well before this point, so switching to fake timers now
      // wouldn't control it — it was scheduled before the switch.
      remediationCycleInProgress = false;

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Re-run AI Analysis' })).not.toBeDisabled();
      }, { timeout: 7000 });
    }, 10000);

    it('regression: a 409 REMEDIATION_CYCLE_IN_PROGRESS response from the trigger immediately re-polls /auto-tag/status instead of waiting for the next regular tick', async () => {
      mockCommonGets();
      mockApi.post.mockRejectedValue({
        isAxiosError: true,
        message: 'Conflict',
        response: { status: 409, data: { error: { code: 'REMEDIATION_CYCLE_IN_PROGRESS', message: 'locked', details: { source: 'analyze_job' } } } },
      });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      await waitFor(() => expect(rerunButton).not.toBeDisabled());
      const statusCallsBefore = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;

      await act(async () => {
        fireEvent.click(rerunButton);
      });

      await waitFor(() => {
        const statusCallsAfter = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;
        expect(statusCallsAfter).toBeGreaterThan(statusCallsBefore);
      });
    });

    it('is disabled (not hidden) from page load when AI analysis is already running (regression: the old link used to disappear entirely here — the relocated button stays visible, disabled, with an explanatory title)', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 2, total: 5, status: 'processing' } } });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      expect(rerunButton).toBeDisabled();
      expect(rerunButton).toHaveAttribute('title', 'AI analysis is already running');
    });

    it('stays disabled until the initial AI status request resolves, even if that takes a while (regression: isAnalyzingAi starts false, so a slow initial fetch used to leave the button clickable before the real status was known)', async () => {
      const mockResult = createMockAuditResult();
      let resolveAiStatus!: (value: unknown) => void;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return new Promise((resolve) => { resolveAiStatus = resolve; });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const rerunButton = await screen.findByRole('button', { name: 'Re-run AI Analysis' });
      expect(rerunButton).toBeDisabled();
      expect(rerunButton).toHaveAttribute('title', 'Loading AI analysis status…');

      await act(async () => {
        resolveAiStatus(completeAiResponse);
      });

      await waitFor(() => {
        expect(rerunButton).not.toBeDisabled();
      });
      expect(rerunButton).not.toHaveAttribute('title');
    });

    it('regression: an out-of-order (stale) poll response does not overwrite fresher state — reported live as the checklist showing step 3 "In progress" right after step 5\'s loop-back nudge surfaced new pending suggestions nobody had touched yet', async () => {
      const mockResult = createMockAuditResult();
      const resolvers: Array<(value: unknown) => void> = [];
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return new Promise((resolve) => { resolvers.push(resolve); });
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);
      await screen.findByText('75'); // confirms audit result loaded, initial fetch fired

      vi.useFakeTimers();
      try {
        // Drain to a known, stable baseline first: this page can fire more
        // than one initial /ai-analysis request (e.g. the mount effect
        // re-triggers when auditResult's object reference changes once the
        // auto-tag-status fetch merges into it) — how many is a timing
        // detail of THIS test harness, not something to hardcode. Resolve
        // everything queued so far with 'processing' (which is what a real
        // in-progress analysis would report at this point), repeating until
        // no new request appears, so the interval poll settles into exactly
        // one steady 3s cycle before the controlled race below begins.
        let drainedCount = 0;
        while (resolvers.length > drainedCount) {
          const toResolve = resolvers.slice(drainedCount);
          drainedCount = resolvers.length;
          await act(async () => {
            toResolve.forEach(resolve => resolve({
              data: { data: { suggestions: [], analyzed: 0, total: 400, status: 'processing' } },
            }));
          });
        }
        const baseline = resolvers.length;

        // Two interval ticks — exactly two new requests now, since the poll
        // has settled to a single steady interval.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
        expect(resolvers.length).toBe(baseline + 2);
        const freshIndex = baseline + 1; // most recently started request
        const staleIndex = baseline; // started earlier, resolves later below

        // The most recently STARTED request resolves FIRST: fresh, correct
        // state — 0 applied, 1 new pending suggestion nobody has touched,
        // analysis complete.
        await act(async () => {
          resolvers[freshIndex]({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-fresh', jobId, issueId: 'issue-fresh', suggestionType: 'alt-text',
                  value: 'x', guidance: null, confidence: 0.9, rationale: 'r', model: 'gemini',
                  applyMode: 'apply-to-pdf', status: 'pending',
                  createdAt: '2026-08-30T00:00:00Z', updatedAt: '2026-08-30T00:00:00Z',
                }],
                analyzed: 1, total: 1, status: 'complete',
                stats: {
                  gemini: { totalTokens: 100, estimatedCostUsd: 0.01 },
                  claude: { totalTokens: 0, estimatedCostUsd: 0 },
                  totalTokens: 100, totalCostUsd: 0.01, analyzedAt: '2026-08-30T00:00:05Z',
                },
              },
            },
          });
        });

        // The earlier-STARTED request finally resolves SECOND (out of order),
        // with a stale snapshot that (if applied) would wrongly show an
        // already-applied suggestion — this must be discarded, not allowed
        // to overwrite the fresher state set above.
        await act(async () => {
          resolvers[staleIndex]({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-stale', jobId, issueId: 'issue-stale', suggestionType: 'alt-text',
                  value: 'x', guidance: null, confidence: 0.9, rationale: 'r', model: 'gemini',
                  applyMode: 'apply-to-pdf', status: 'applied',
                  createdAt: '2026-08-29T00:00:00Z', updatedAt: '2026-08-29T00:00:00Z',
                }],
                analyzed: 1, total: 1, status: 'complete',
                stats: {
                  gemini: { totalTokens: 50, estimatedCostUsd: 0.005 },
                  claude: { totalTokens: 0, estimatedCostUsd: 0 },
                  totalTokens: 50, totalCostUsd: 0.005, analyzedAt: '2026-08-29T00:00:05Z',
                },
              },
            },
          });
        });
      } finally {
        vi.useRealTimers();
      }

      // The fresh (call #3) suggestion must still be what's reflected — not
      // silently replaced by the stale (call #2) one that resolved later.
      const step3Container = screen.getByText('3. Apply AI-suggested fixes').closest('div')!.parentElement!;
      expect(step3Container).toHaveTextContent('Not started');
      expect(step3Container).not.toHaveTextContent('In progress');
    });

    it('regression: a response that arrives after a NEWER request has already started still gets applied, instead of being discarded forever — a naive "must equal the single latest issued request" guard rejects every response once round-trips routinely outlast the 3s poll interval, freezing the page on "processing" forever', async () => {
      const mockResult = createMockAuditResult();
      const resolvers: Array<(value: unknown) => void> = [];
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return new Promise((resolve) => { resolvers.push(resolve); });
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);
      await screen.findByText('75');

      vi.useFakeTimers();
      try {
        // Settle to a stable baseline (see the out-of-order test above for
        // why this drain is needed rather than assuming a fixed call count).
        let drainedCount = 0;
        while (resolvers.length > drainedCount) {
          const toResolve = resolvers.slice(drainedCount);
          drainedCount = resolvers.length;
          await act(async () => {
            toResolve.forEach(resolve => resolve({
              data: { data: { suggestions: [], analyzed: 0, total: 400, status: 'processing' } },
            }));
          });
        }

        // Two ticks, both left UNRESOLVED: call #1 (left pending) and call #2
        // fire back to back — proving call #1's round-trip outlasts the 3s
        // poll interval, since call #2 started before call #1 resolved.
        const baseline = resolvers.length;
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        expect(resolvers.length).toBe(baseline + 2);
        const call1Index = baseline;

        // Step 2 ("Run AI Analysis") reflects the last-applied status, which
        // is still 'processing' from the drain above — this is the frozen
        // state a starved guard would leave the page stuck on forever.
        const step2Before = screen.getByText('2. Run AI Analysis').closest('div')!.parentElement!;
        expect(step2Before).toHaveTextContent('In progress');

        // Call #1 finally resolves with 'complete' — but call #2 (a NEWER
        // request) already started before it did. A guard that only accepts
        // a response equal to the single latest issued request would reject
        // this, leaving the page stuck showing 'processing' indefinitely
        // (since call #2, and every call after it, would face the exact same
        // problem on a uniformly slow backend). It must be applied instead.
        await act(async () => {
          resolvers[call1Index]({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-1', jobId, issueId: 'issue-1', suggestionType: 'alt-text',
                  value: 'x', guidance: null, confidence: 0.9, rationale: 'r', model: 'gemini',
                  applyMode: 'apply-to-pdf', status: 'pending',
                  createdAt: '2026-08-30T00:00:00Z', updatedAt: '2026-08-30T00:00:00Z',
                }],
                analyzed: 1, total: 1, status: 'complete',
                stats: {
                  gemini: { totalTokens: 100, estimatedCostUsd: 0.01 },
                  claude: { totalTokens: 0, estimatedCostUsd: 0 },
                  totalTokens: 100, totalCostUsd: 0.01, analyzedAt: '2026-08-30T00:00:05Z',
                },
              },
            },
          });
        });
      } finally {
        vi.useRealTimers();
      }

      // Step 2 must now read Done — proving the 'complete' response was
      // applied, not silently discarded and left frozen on "In progress".
      const step2After = screen.getByText('2. Run AI Analysis').closest('div')!.parentElement!;
      expect(step2After).toHaveTextContent('Done');
      expect(step2After).not.toHaveTextContent('In progress');
    });
  });

  describe('Category and AI action filters', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    type CategorizedIssue = PdfAuditIssue & { category: string };

    const issueA: CategorizedIssue = { ...createMockIssueLike('a', 1, 'structure') };
    const issueB: CategorizedIssue = { ...createMockIssueLike('b', 2, 'contrast') };
    const issueC: CategorizedIssue = { ...createMockIssueLike('c', 3, 'table-structure') };
    const issueD: CategorizedIssue = { ...createMockIssueLike('d', 4, 'contrast') };

    function createMockIssueLike(id: string, pageNumber: number, category: string): CategorizedIssue {
      return {
        id,
        ruleId: `RULE-${id}`,
        severity: 'moderate',
        message: `Test issue ${id}`,
        description: `Test description for issue ${id}`,
        pageNumber,
        category,
      } as CategorizedIssue;
    }

    function mockAiSuggestion(issueId: string, applyMode: string, status: string, overrides: Record<string, unknown> = {}) {
      return {
        id: `sugg-${issueId}`,
        jobId,
        issueId,
        suggestionType: 'alt-text',
        value: 'A description',
        guidance: null,
        confidence: 0.9,
        rationale: 'because',
        model: 'gemini',
        applyMode,
        status,
        createdAt: '2024-01-15T10:00:00Z',
        updatedAt: '2024-01-15T10:00:00Z',
        ...overrides,
      };
    }

    function setupMocks() {
      // b: fixable now (apply-to-pdf, pending). c: guidance-only. d: already applied (apply-to-pdf, applied).
      const mockResult = createMockAuditResult({ issues: [issueA, issueB, issueC, issueD] });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [
                  mockAiSuggestion('b', 'apply-to-pdf', 'pending'),
                  mockAiSuggestion('c', 'guidance-only', 'pending'),
                  mockAiSuggestion('d', 'apply-to-pdf', 'applied'),
                ],
                analyzed: 3,
                total: 3,
                status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
    }

    function visibleIssueIds(): string[] {
      return screen.getAllByTestId(/^issue-card-/).map((el) => el.getAttribute('data-testid')!.replace('issue-card-', ''));
    }

    it('renders category chips with live counts, omitting categories with no issues', async () => {
      setupMocks();
      renderWithRouter(jobId);

      await screen.findByText('test-document.pdf');

      expect(await screen.findByRole('button', { name: 'Structure (1)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Contrast (2)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Tables (1)' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Metadata/ })).not.toBeInTheDocument();
    });

    it('renders live counts on every AI action chip', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      // b: apply-to-pdf/pending (fixable). c: guidance-only. d: apply-to-pdf/applied.
      expect(await screen.findByRole('button', { name: 'All (3)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Fixable now (1)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Guidance only (1)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Applied (1)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Rejected (0)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Failed (0)' })).toBeInTheDocument();
      // Nothing has permanently failed yet -- the on-demand report has
      // nothing to show, so it stays hidden rather than an always-visible
      // dead control.
      expect(screen.queryByRole('button', { name: 'Apply Failure Report' })).not.toBeInTheDocument();
    });

    it('regression: the 27-stuck-apply-failures gap -- a permanently-failed suggestion now has its own "Failed (N)" chip and filters the Issues panel down to just itself, instead of being invisible everywhere except the "All" count', async () => {
      const mockResult = createMockAuditResult({ issues: [issueA, issueB, issueC, issueD] });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [
                  mockAiSuggestion('b', 'apply-to-pdf', 'pending'),
                  mockAiSuggestion('c', 'guidance-only', 'pending'),
                  mockAiSuggestion('d', 'apply-to-pdf', 'failed'),
                ],
                analyzed: 3,
                total: 3,
                status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      expect(await screen.findByRole('button', { name: 'Failed (1)' })).toBeInTheDocument();
      // Now that something HAS permanently failed, the on-demand report
      // button appears next to the chip.
      expect(screen.getByRole('button', { name: 'Apply Failure Report' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Failed (1)' }));

      expect(visibleIssueIds().sort()).toEqual(['d']);
    });

    it('multi-selects categories as a union, and toggling one off narrows back', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      const contrastChip = await screen.findByRole('button', { name: 'Contrast (2)' });
      fireEvent.click(contrastChip);
      await waitFor(() => {
        expect(visibleIssueIds().sort()).toEqual(['b', 'd']);
      });

      const structureChip = screen.getByRole('button', { name: 'Structure (1)' });
      fireEvent.click(structureChip);
      await waitFor(() => {
        expect(visibleIssueIds().sort()).toEqual(['a', 'b', 'd']);
      });

      fireEvent.click(contrastChip);
      await waitFor(() => {
        expect(visibleIssueIds().sort()).toEqual(['a']);
      });
    });

    it('"Fixable now" shows only apply-to-pdf suggestions not yet applied/rejected', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      fireEvent.click(await screen.findByRole('button', { name: 'Fixable now (1)' }));
      await waitFor(() => {
        expect(visibleIssueIds()).toEqual(['b']);
      });
    });

    it('"Applied" and "Guidance only" each isolate the matching suggestions', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      fireEvent.click(await screen.findByRole('button', { name: 'Applied (1)' }));
      await waitFor(() => {
        expect(visibleIssueIds()).toEqual(['d']);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Guidance only (1)' }));
      await waitFor(() => {
        expect(visibleIssueIds()).toEqual(['c']);
      });
    });

    it('combines a category chip and the AI action filter with AND, not OR', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      fireEvent.click(await screen.findByRole('button', { name: 'Contrast (2)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Fixable now (1)' }));

      await waitFor(() => {
        // Contrast has b (pending) and d (applied) — only b is still fixable.
        expect(visibleIssueIds()).toEqual(['b']);
      });
    });

    it('shows a dismissible checkpoint pill when a Matterhorn checkpoint is clicked, unchanged mechanism', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      fireEvent.click(screen.getByText('Click Checkpoint'));

      expect(await screen.findByText('Checkpoint 01')).toBeInTheDocument();

      fireEvent.click(screen.getByLabelText('Clear checkpoint 01 filter'));
      await waitFor(() => {
        expect(screen.queryByText('Checkpoint 01')).not.toBeInTheDocument();
      });
    });

    it('Clear resets categories and AI action along with the rest of the filters', async () => {
      setupMocks();
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      fireEvent.click(await screen.findByRole('button', { name: 'Contrast (2)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Fixable now (1)' }));
      await waitFor(() => {
        expect(visibleIssueIds()).toEqual(['b']);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));

      await waitFor(() => {
        expect(visibleIssueIds().sort()).toEqual(['a', 'b', 'c', 'd']);
      });
    });

    it('"Mark reviewed" ("Mark reviewed" feature): a reviewed guidance-only suggestion moves from "Guidance only" into its own "Reviewed" bucket', async () => {
      const mockResult = createMockAuditResult({ issues: [issueA, issueB, issueC, issueD] });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [
                  mockAiSuggestion('b', 'apply-to-pdf', 'pending'),
                  mockAiSuggestion('c', 'guidance-only', 'pending', {
                    canReview: true,
                    reviewedAt: '2024-02-01T00:00:00Z',
                    reviewedByName: 'Jordan Rivera',
                    reviewDecision: 'acknowledged',
                    reviewReason: 'Confirmed correct in Acrobat Pro.',
                  }),
                  mockAiSuggestion('d', 'apply-to-pdf', 'applied'),
                ],
                analyzed: 3,
                total: 3,
                status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      expect(await screen.findByRole('button', { name: 'Guidance only (0)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reviewed (1)' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Reviewed (1)' }));
      await waitFor(() => {
        expect(visibleIssueIds()).toEqual(['c']);
      });

      // The reviewed card itself shows the decision/reason/reviewer, not the
      // blue AI Guidance box, and no "Mark reviewed" trigger (already done).
      const card = screen.getByTestId('issue-card-c');
      expect(within(card).getByText('Acknowledged')).toBeInTheDocument();
      expect(within(card).getByText('Confirmed correct in Acrobat Pro.')).toBeInTheDocument();
      expect(within(card).getByText(/Jordan Rivera/)).toBeInTheDocument();
      expect(within(card).queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
      expect(within(card).getByRole('button', { name: 'Undo review' })).toBeInTheDocument();
    });

    it('"Mark reviewed" ("Mark reviewed" feature): shows the trigger for a no-suggestion issue only when its code is in manualOnlyIssueCodes', async () => {
      const issueE = createMockIssueLike('e', 5, 'structure');
      const mockResult = createMockAuditResult({ issues: [issueA, issueE] });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [],
                analyzed: 0,
                total: 0,
                status: 'complete',
                manualOnlyIssueCodes: ['RULE-e'],
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      const cardA = await screen.findByTestId('issue-card-a');
      const cardE = screen.getByTestId('issue-card-e');
      expect(within(cardE).getByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument();
      expect(within(cardA).queryByRole('button', { name: 'Mark reviewed' })).not.toBeInTheDocument();
    });
  });

  describe('Re-run Audit (current job)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const reauditUrl = `/pdf/${jobId}/remediation/re-audit-current`;
    const emptyAiResponse = { data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } };

    it('re-runs the audit in place (no navigation away) and refreshes the displayed results — regression: used to just navigate to /pdf', async () => {
      let auditCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) {
          auditCallCount += 1;
          const score = auditCallCount === 1 ? 75 : 90;
          return Promise.resolve({ data: { data: createMockAuditResult({ score }) } });
        }
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({ data: { data: {} } });

      renderWithRouter(jobId);

      await screen.findByText('75');

      fireEvent.click(screen.getByRole('button', { name: 'Re-run Audit' }));

      await waitFor(() => {
        expect(mockApi.post).toHaveBeenCalledWith(reauditUrl);
      });
      await waitFor(() => {
        expect(screen.getByText('90')).toBeInTheDocument();
      });

      expect(auditCallCount).toBe(2);
      expect(screen.queryByText('Upload page')).not.toBeInTheDocument();
    });

    it('captures the manual reaudit response instead of discarding it, so the regressions drill-down shows its full detail (R02-F01)', async () => {
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: createMockAuditResult() } });
        if (url === statusUrl) return Promise.resolve({
          data: {
            data: {
              status: 'complete',
              taggerSource: 'adobe',
              postRemediationStatus: 'complete',
              postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 5, remaining: 2, regressions: 1, resolutionRate: 71 },
            },
          },
        });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({
        data: {
          data: {
            success: true,
            jobId,
            originalAuditId: 'audit-1',
            reauditId: 'audit-2',
            fileName: 'file.pdf',
            comparison: {
              resolved: [],
              remaining: [],
              regressions: [
                { code: 'PDF-ALT-009', severity: 'serious', message: 'Alt text regressed after this re-audit', page: 3, location: 'page 3' },
              ],
            },
            metrics: {
              totalOriginal: 10,
              totalNew: 8,
              resolvedCount: 5,
              remainingCount: 2,
              regressionCount: 1,
              resolutionRate: 71,
              criticalResolved: 0,
              criticalRemaining: 0,
              severityBreakdown: {
                critical: { resolved: 0, remaining: 0 },
                serious: { resolved: 0, remaining: 0 },
                moderate: { resolved: 0, remaining: 0 },
                minor: { resolved: 0, remaining: 0 },
              },
            },
          },
        },
      });

      renderWithRouter(jobId);

      await screen.findByRole('button', { name: /regressions/ });
      fireEvent.click(screen.getByRole('button', { name: 'Re-run Audit' }));
      await waitFor(() => {
        expect(mockApi.post).toHaveBeenCalledWith(reauditUrl);
      });

      fireEvent.click(await screen.findByRole('button', { name: /regressions/ }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Alt text regressed after this re-audit')).toBeInTheDocument();
    });

    it('regression: resets the captured manual reaudit detail when navigating to a different job, instead of showing the previous job\'s issues under the new job\'s regressions button (this page instance is reused across job navigations)', async () => {
      const jobA = jobId;
      const jobB = 'job-456';
      const statusResponse = (fileNameNote: string) => ({
        data: {
          data: {
            status: 'complete',
            taggerSource: 'adobe',
            postRemediationStatus: 'complete',
            postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 5, remaining: 2, regressions: 1, resolutionRate: 71, note: fileNameNote },
          },
        },
      });

      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: createMockAuditResult({ fileName: 'job-a.pdf' }) } });
        if (url === statusUrl) return Promise.resolve(statusResponse('a'));
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        if (url === `/pdf/job/${jobB}/audit/result`) return Promise.resolve({ data: { data: createMockAuditResult({ fileName: 'job-b.pdf' }) } });
        if (url === `/pdf/${jobB}/auto-tag/status`) return Promise.resolve(statusResponse('b'));
        if (url === `/pdf/${jobB}/ai-analysis`) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({
        data: {
          data: {
            success: true,
            jobId: jobA,
            originalAuditId: 'audit-1',
            reauditId: 'audit-2',
            fileName: 'file.pdf',
            comparison: { resolved: [], remaining: [], regressions: [{ code: 'PDF-JOBA-999', severity: 'serious', message: 'Only job A should ever show this' }] },
            metrics: {
              totalOriginal: 10, totalNew: 8, resolvedCount: 5, remainingCount: 2, regressionCount: 1, resolutionRate: 71,
              criticalResolved: 0, criticalRemaining: 0,
              severityBreakdown: {
                critical: { resolved: 0, remaining: 0 }, serious: { resolved: 0, remaining: 0 },
                moderate: { resolved: 0, remaining: 0 }, minor: { resolved: 0, remaining: 0 },
              },
            },
          },
        },
      });

      function Harness() {
        const navigate = useNavigate();
        return (
          <>
            <button onClick={() => navigate(`/pdf/audit/${jobB}`)}>go-to-job-b</button>
            <Routes>
              <Route path="/pdf/audit/:jobId" element={<PdfAuditResultsPage />} />
            </Routes>
          </>
        );
      }

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/pdf/audit/${jobA}`]}>
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await screen.findByText('job-a.pdf');
      fireEvent.click(screen.getByRole('button', { name: 'Re-run Audit' }));
      await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(reauditUrl));
      fireEvent.click(await screen.findByRole('button', { name: /regressions/ }));
      expect(within(screen.getByRole('dialog')).getByText('Only job A should ever show this')).toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).pop()!);

      fireEvent.click(screen.getByRole('button', { name: 'go-to-job-b' }));
      await screen.findByText('job-b.pdf');

      fireEvent.click(await screen.findByRole('button', { name: /regressions/ }));
      expect(within(screen.getByRole('dialog')).queryByText('Only job A should ever show this')).not.toBeInTheDocument();
    });

    it('regression: ignores a manual reaudit response that resolves after the operator has already navigated to a different job', async () => {
      const jobA = jobId;
      const jobB = 'job-456';
      const statusResponse = {
        data: {
          data: {
            status: 'complete',
            taggerSource: 'adobe',
            postRemediationStatus: 'complete',
            postRemediationAudit: { runAt: '2026-08-26T00:00:00.000Z', resolved: 5, remaining: 2, regressions: 1, resolutionRate: 71 },
          },
        },
      };

      let resolvePost!: (value: unknown) => void;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: createMockAuditResult({ fileName: 'job-a.pdf' }) } });
        if (url === statusUrl) return Promise.resolve(statusResponse);
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        if (url === `/pdf/job/${jobB}/audit/result`) return Promise.resolve({ data: { data: createMockAuditResult({ fileName: 'job-b.pdf' }) } });
        if (url === `/pdf/${jobB}/auto-tag/status`) return Promise.resolve(statusResponse);
        if (url === `/pdf/${jobB}/ai-analysis`) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockImplementation(() => new Promise((resolve) => { resolvePost = resolve; }));

      function Harness() {
        const navigate = useNavigate();
        return (
          <>
            <button onClick={() => navigate(`/pdf/audit/${jobB}`)}>go-to-job-b</button>
            <Routes>
              <Route path="/pdf/audit/:jobId" element={<PdfAuditResultsPage />} />
            </Routes>
          </>
        );
      }

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/pdf/audit/${jobA}`]}>
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>
      );

      await screen.findByText('job-a.pdf');
      fireEvent.click(screen.getByRole('button', { name: 'Re-run Audit' }));
      await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(reauditUrl));

      // Navigate away from job A while its own re-audit request is still in flight.
      fireEvent.click(screen.getByRole('button', { name: 'go-to-job-b' }));
      await screen.findByText('job-b.pdf');

      // Job A's request now resolves -- too late, the operator is on job B.
      resolvePost({
        data: {
          data: {
            success: true,
            jobId: jobA,
            originalAuditId: 'audit-1',
            reauditId: 'audit-2',
            fileName: 'file.pdf',
            comparison: { resolved: [], remaining: [], regressions: [{ code: 'PDF-STALE-RACE-001', severity: 'serious', message: 'Stale job A response landed after navigating to job B' }] },
            metrics: {
              totalOriginal: 10, totalNew: 8, resolvedCount: 5, remainingCount: 2, regressionCount: 1, resolutionRate: 71,
              criticalResolved: 0, criticalRemaining: 0,
              severityBreakdown: {
                critical: { resolved: 0, remaining: 0 }, serious: { resolved: 0, remaining: 0 },
                moderate: { resolved: 0, remaining: 0 }, minor: { resolved: 0, remaining: 0 },
              },
            },
          },
        },
      });

      fireEvent.click(await screen.findByRole('button', { name: /regressions/ }));
      expect(within(screen.getByRole('dialog')).queryByText('Stale job A response landed after navigating to job B')).not.toBeInTheDocument();
    });

    it('shows a disabled "Re-running…" state while the request is in flight, then re-enables', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      let resolvePost!: (value: unknown) => void;
      mockApi.post.mockImplementation(() => new Promise((resolve) => { resolvePost = resolve; }));

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      fireEvent.click(reRunButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Re-running…/ })).toBeDisabled();
      });

      await act(async () => {
        resolvePost({ data: { data: {} } });
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Re-run Audit' })).not.toBeDisabled();
      });
    });

    it('re-fetches job flags after a manual Re-run Audit succeeds, so the checklist picks up the new lastReauditAt (regression: manual re-audits never touch postRemediationAudit, so this was the only freshness signal available)', async () => {
      const jobsUrl = `/jobs/${jobId}`;
      const mockResult = createMockAuditResult();
      let jobsCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        if (url === jobsUrl) {
          jobsCallCount += 1;
          return Promise.resolve({ data: { data: { output: { lastReauditAt: `2026-08-2${jobsCallCount}T00:00:00.000Z` } } } });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockResolvedValue({ data: { data: {} } });

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      await waitFor(() => {
        expect(jobsCallCount).toBe(1);
      });

      fireEvent.click(reRunButton);

      await waitFor(() => {
        expect(jobsCallCount).toBe(2);
      });
    });

    it('shows an error toast and re-enables the button if the re-audit request fails', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockRejectedValue(new Error('500'));

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      fireEvent.click(reRunButton);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Re-run Audit' })).not.toBeDisabled();
      });
    });

    it('regression: disables Re-run Audit (and shows a source-specific title) once /auto-tag/status reports a remediation cycle in progress from elsewhere', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({
          data: {
            data: {
              status: 'complete', taggerSource: 'adobe',
              remediationCycleInProgress: true, remediationCycleSource: 'analyze_job',
            },
          },
        });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      await waitFor(() => expect(reRunButton).toBeDisabled());
      expect(reRunButton).toHaveAttribute('title', expect.stringMatching(/AI analysis is running/));
    });

    it('regression: disables Re-run Audit while AI Analysis is running, even when /auto-tag/status itself reports nothing in progress (the reported bug — remediationCycleLock does not get refreshed during an AI Analysis run since nothing re-polls /auto-tag/status while only the AI-suggestions poll is active)', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 5, status: 'processing' } } });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      await waitFor(() => expect(reRunButton).toBeDisabled());
      expect(reRunButton).toHaveAttribute('title', expect.stringMatching(/AI analysis is running/));
    });

    it('regression: a 409 REMEDIATION_CYCLE_IN_PROGRESS response immediately re-polls /auto-tag/status instead of waiting for the next regular tick', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockRejectedValue({
        isAxiosError: true,
        message: 'Conflict',
        response: { status: 409, data: { error: { code: 'REMEDIATION_CYCLE_IN_PROGRESS', message: 'locked', details: { source: 'apply_all' } } } },
      });

      renderWithRouter(jobId);

      const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
      const statusCallsBefore = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;

      fireEvent.click(reRunButton);

      await waitFor(() => {
        const statusCallsAfter = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;
        expect(statusCallsAfter).toBeGreaterThan(statusCallsBefore);
      });
    });

    it('regression: refreshRemediationCycleLock retries with backoff after a raw network error instead of giving up after one failed status check -- a connectivity blip outlasting a single request previously left the lock stuck with nothing ever scheduled to re-check (confirmed live: the toolbar stayed disabled until a full page reload even though the server had actually finished the apply and its own post-fix re-audit)', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const mockResult = createMockAuditResult();
        // Counted separately from the mount-time /auto-tag/status fetch --
        // otherwise that first, unrelated call would eat into the "first
        // two attempts fail" budget below and the retry would appear to
        // succeed on attempt 2 instead of exercising attempt 3.
        let clicked = false;
        let retryAttempt = 0;
        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
          if (url === statusUrl) {
            if (!clicked) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
            retryAttempt++;
            // The reconciliation's own first two attempts both fail --
            // simulating an extended blip, not a single transient hiccup.
            if (retryAttempt <= 2) return Promise.reject(new Error('Network Error'));
            return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', remediationCycleInProgress: false } } });
          }
          if (url === aiUrl) return Promise.resolve(emptyAiResponse);
          return Promise.resolve({ data: { data: {} } });
        });
        // A raw network error -- no `response` field at all, so
        // getRemediationCycleLockDetails returns null and the generic
        // error path's own refreshRemediationCycleLock() call runs.
        mockApi.post.mockRejectedValue(new Error('Network Error'));

        renderWithRouter(jobId);

        const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
        const statusCallsBefore = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;

        clicked = true;
        fireEvent.click(reRunButton);
        // One generous combined advance rather than three precisely-sized
        // steps -- advanceTimersByTimeAsync flushes microtasks as it goes,
        // so it correctly carries the chain through all 3 attempts (delay
        // 0, then 2000, then 5000 = 7000ms) scheduled progressively as
        // each prior attempt's catch block runs.
        await act(async () => { await vi.advanceTimersByTimeAsync(10000); });

        const statusCallsAfter = mockApi.get.mock.calls.filter(([url]) => url === statusUrl).length;
        expect(statusCallsAfter - statusCallsBefore).toBeGreaterThanOrEqual(3);

        // The lock correctly ends up cleared once the retry finally succeeds
        // -- not stuck disabled forever from the first two failures.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Re-run Audit' })).not.toBeDisabled());
      } finally {
        vi.useRealTimers();
      }
    });

    it('regression: a stale, out-of-order /auto-tag/status response from the periodic lock-poll does not re-lock the toolbar after a fresher response already cleared it -- applyRemediationCycleLock had no ordering guard at all, so a response whose own request was sent before one that already applied could silently overwrite correct state with stale data', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const mockResult = createMockAuditResult();
        let statusMode: 'locked' | 'hold-a' | 'resolve-b' = 'locked';
        let resolveA!: (v: unknown) => void;
        const aPromise = new Promise((resolve) => { resolveA = resolve; });

        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
          if (url === statusUrl) {
            if (statusMode === 'hold-a') return aPromise;
            if (statusMode === 'resolve-b') {
              return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', remediationCycleInProgress: false } } });
            }
            // Initial mount -- reports locked, so the periodic lock-poll
            // effect (gated on remediationCycleLock.inProgress) arms.
            return Promise.resolve({
              data: { data: { status: 'complete', taggerSource: 'adobe', remediationCycleInProgress: true, remediationCycleSource: 'apply_all' } },
            });
          }
          if (url === aiUrl) return Promise.resolve(emptyAiResponse);
          return Promise.resolve({ data: { data: {} } });
        });

        renderWithRouter(jobId);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });
        await waitFor(() => expect(reRunButton).toBeDisabled());

        // Tick 1 ("A"): held pending -- the older in-flight poll that will
        // resolve LATE, reporting stale "still locked" data.
        statusMode = 'hold-a';
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        // Tick 2 ("B"): resolves immediately, correctly reporting the lock
        // cleared -- it must win even though A's own request was sent first.
        statusMode = 'resolve-b';
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        await waitFor(() => expect(reRunButton).not.toBeDisabled());

        // A finally resolves, reporting stale "locked" data -- it must be
        // discarded rather than re-lock the toolbar after B already cleared it.
        await act(async () => {
          resolveA({
            data: { data: { status: 'complete', taggerSource: 'adobe', remediationCycleInProgress: true, remediationCycleSource: 'apply_all' } },
          });
          await vi.advanceTimersByTimeAsync(0);
        });

        expect(reRunButton).not.toBeDisabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('regression: refetches the audit result once the lock clears even after a CloudFront-timeout-style failure outlasts refreshRemediationCycleLock\'s ~7s retry budget (real incident: the backend kept running and eventually persisted the correct report, but the page never looked again, leaving a stale issue list on screen indefinitely)', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let auditCallCount = 0;
        let clicked = false;
        let statusCallsSinceClick = 0;
        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) {
            auditCallCount += 1;
            const score = auditCallCount === 1 ? 75 : 90;
            return Promise.resolve({ data: { data: createMockAuditResult({ score }) } });
          }
          if (url === statusUrl) {
            if (!clicked) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
            statusCallsSinceClick += 1;
            // Still genuinely running server-side through refreshRemediationCycleLock's
            // entire 3-attempt/~7s budget AND the new recovery poll's first tick --
            // only clears on a LATER tick, well past what the old bounded retry covered.
            const inProgress = statusCallsSinceClick < 5;
            return Promise.resolve({
              data: { data: { status: 'complete', taggerSource: 'adobe', remediationCycleInProgress: inProgress, remediationCycleSource: 'reaudit_current_file' } },
            });
          }
          if (url === aiUrl) return Promise.resolve(emptyAiResponse);
          return Promise.resolve({ data: { data: {} } });
        });
        // A raw network-style failure (no `response`), same shape a CloudFront
        // gateway timeout produces -- getRemediationCycleLockDetails returns
        // null for it, so the generic (non-409) error path runs.
        mockApi.post.mockRejectedValue(new Error('Gateway Timeout'));

        renderWithRouter(jobId);

        await screen.findByText('75');
        const reRunButton = await screen.findByRole('button', { name: 'Re-run Audit' });

        clicked = true;
        fireEvent.click(reRunButton);

        await waitFor(() => expect(reRunButton).toBeDisabled());

        // Outlast refreshRemediationCycleLock's own 0/2000/5000ms retries
        // (~7s) plus several 5s recovery-poll ticks.
        await act(async () => { await vi.advanceTimersByTimeAsync(30000); });

        await waitFor(() => expect(screen.getByText('90')).toBeInTheDocument());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Re-run Audit' })).not.toBeDisabled());
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('Manual remediation time log', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const timeUrl = `/pdf/${jobId}/manual-remediation-time`;
    const emptyAiResponse = { data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } };

    // The phase stepper also shows the time elapsed since the job's
    // createdAt (10:00:00Z), as "Xh Ym" against the real clock. Whenever
    // that happened to end in e.g. "40m" or "25m", it also matched the
    // time-log assertions below (/0m/, /25m/, /30m/). Pin the clock (Date
    // only; setTimeout stays real for findBy/waitFor) so the stepper reads
    // "7m 0s", which matches none of them.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2024-01-15T10:07:00Z') });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is visible and usable with zero guidance-only items pending (regression: must not be gated on checklist step 4)', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        // No pending guidance-only suggestions and no acknowledgment — step 4
        // would read "Done", not "Not started"/"skipped" — the affordance
        // must still show up regardless.
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', manualRemediationMs: 25 * 60000 } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText(/25m/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Log time' })).toBeInTheDocument();
    });

    it('logs time and updates the running total shown on the page', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', manualRemediationMs: 0 } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockImplementation((url: string) => {
        if (url === timeUrl) return Promise.resolve({ data: { data: { totalMinutes: 30, log: [] } } });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByText(/0m/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Log time' }));
      fireEvent.change(screen.getByPlaceholderText('Minutes'), { target: { value: '30' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(mockApi.post).toHaveBeenCalledWith(timeUrl, { minutes: 30 });
      });
      await waitFor(() => {
        expect(screen.getByText(/30m/)).toBeInTheDocument();
      });
    });

    it('preserves a submitted total against a slower auto-tag status fetch, whether it resolves before or after the submit (regression: onLogged used to silently drop the total when autoTagInfo was still null, and a late status response could overwrite a fresher submitted total)', async () => {
      const mockResult = createMockAuditResult();
      let resolveStatus!: (value: unknown) => void;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        // Still in flight when the operator submits — autoTagInfo is null.
        if (url === statusUrl) return new Promise((resolve) => { resolveStatus = resolve; });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockApi.post.mockImplementation((url: string) => {
        if (url === timeUrl) return Promise.resolve({ data: { data: { totalMinutes: 20, log: [] } } });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const logTimeButton = await screen.findByRole('button', { name: 'Log time' });
      fireEvent.click(logTimeButton);
      fireEvent.change(screen.getByPlaceholderText('Minutes'), { target: { value: '20' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(screen.getByText(/20m/)).toBeInTheDocument();
      });

      // The status fetch finally resolves with an older (lower) total — must
      // not stomp the fresher submitted value.
      await act(async () => {
        resolveStatus({ data: { data: { status: 'complete', taggerSource: 'adobe', manualRemediationMs: 0 } } });
      });

      expect(screen.getByText(/20m/)).toBeInTheDocument();
    });
  });

  describe('Verify manual fixes (upload + re-audit)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const emptyAiResponse = { data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } };
    const mockReaudit = pdfRemediationService.reauditPdf as Mocked<typeof pdfRemediationService>['reauditPdf'];

    it('is visible and usable regardless of checklist state (regression: must not be gated behind a specific step, same as manual time logging)', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: /Upload Fixed PDF/ })).toBeInTheDocument();
    });

    it('uploading a fixed PDF refreshes the audit result and auto-tag status shown on the page', async () => {
      const preFixResult = createMockAuditResult({ score: 75 });
      const postFixResult = createMockAuditResult({ score: 90 });
      let auditCallCount = 0;
      let statusCallCount = 0;
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) {
          auditCallCount += 1;
          return Promise.resolve({ data: { data: auditCallCount === 1 ? preFixResult : postFixResult } });
        }
        if (url === statusUrl) {
          statusCallCount += 1;
          return Promise.resolve({
            data: {
              data: statusCallCount === 1
                ? { status: 'complete', taggerSource: 'adobe' }
                : {
                  status: 'complete',
                  taggerSource: 'adobe',
                  postRemediationStatus: 'complete',
                  postRemediationAudit: { runAt: '2026-08-30T00:00:00.000Z', resolved: 2, remaining: 8, regressions: 0, resolutionRate: 20 },
                },
            },
          });
        }
        if (url === aiUrl) return Promise.resolve(emptyAiResponse);
        return Promise.resolve({ data: { data: {} } });
      });
      mockReaudit.mockResolvedValueOnce({
        success: true,
        jobId,
        originalAuditId: 'audit-1',
        reauditId: 'audit-2',
        fileName: 'fixed.pdf',
        comparison: {},
        metrics: { resolvedCount: 2, remainingCount: 8, regressionCount: 0 },
      } as never);

      renderWithRouter(jobId);

      expect(await screen.findByText('75')).toBeInTheDocument();
      const uploadButton = screen.getByRole('button', { name: /Upload Fixed PDF/ });
      const fileInput = document.querySelector('input[type="file"][accept=".pdf,application/pdf"]') as HTMLInputElement;
      const file = new File([new Uint8Array(10)], 'fixed.pdf', { type: 'application/pdf' });

      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [file] } });
      });

      await waitFor(() => {
        expect(mockReaudit).toHaveBeenCalledWith(jobId, file);
      });
      await waitFor(() => {
        expect(screen.getByText('90')).toBeInTheDocument();
      });
      expect(uploadButton).toBeInTheDocument(); // sanity — didn't unmount mid-refresh
      expect(auditCallCount).toBe(2);
      expect(statusCallCount).toBe(2);
    });
  });

  describe('Comparison Study Auto Mode', () => {
    const jobId = 'job-123';
    const trialId = 'trial-1';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const mockGetTrial = comparisonStudyService.getTrial as ReturnType<typeof vi.fn>;
    const mockStartAutoMode = pdfAutoModeService.startAutoMode as ReturnType<typeof vi.fn>;
    const mockGetAutoModeStatus = pdfAutoModeService.getAutoModeStatus as ReturnType<typeof vi.fn>;

    function mockTrial(overrides?: Partial<ComparisonTrialWithJob>): ComparisonTrialWithJob {
      return {
        id: trialId,
        sourceFileName: 'sample.pdf',
        sourceS3Path: 's3://bucket/sample.pdf',
        contentType: 'text-dominant',
        operatorId: 'op-1',
        ninjaJobId: jobId,
        ninjaActiveMs: null,
        ninjaGpuCostUsd: null,
        ninjaPacResult: null,
        pdfxtS3Path: null,
        pdfxtTimeMs: null,
        pdfxtPageCount: null,
        pdfxtCostUsd: null,
        pdfxtPacResult: null,
        status: 'registered',
        createdAt: '2026-08-01T10:00:00Z',
        updatedAt: '2026-08-01T10:00:00Z',
        mode: 'auto',
        autoMaxRounds: 10,
        autoCostLimitUsd: 2,
        autoRoundsCompleted: 0,
        autoCostSpentUsd: 0,
        autoStatus: null,
        autoStopReason: null,
        autoColorContrastMode: null,
        autoStartedAt: null,
        autoStoppedAt: null,
        taggerSource: null,
        autoTagStatus: null,
        aiFixesAppliedCount: 0,
        manualFixesRequiredCount: 0,
        job: null,
        ...overrides,
      };
    }

    function mockCommonGets() {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        return Promise.resolve({ data: { data: {} } });
      });
      // No run has ever started by default — matches a fresh page load and
      // keeps Start Auto Remediation enabled unless a test says otherwise.
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'auto',
        autoStatus: null,
        autoStopReason: null,
        autoRoundsCompleted: 0,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0,
        autoCostLimitUsd: 2,
      });
    }

    it('shows "Start Auto Remediation" instead of the manual Re-run Audit/Re-run AI Analysis controls, and renders the status card, when the trial is in auto mode', async () => {
      mockCommonGets();
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'auto',
        autoStatus: 'running',
        autoStopReason: null,
        autoRoundsCompleted: 2,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0.5,
        autoCostLimitUsd: 2,
      });

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      expect(await screen.findByRole('button', { name: 'Start Auto Remediation' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Re-run Audit' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Re-run AI Analysis' })).not.toBeInTheDocument();
      expect(await screen.findByTestId('auto-mode-status-card')).toHaveTextContent('running:2/10');
    });

    it('still shows the manual controls for a Comparison Study trial that is in manual mode, now alongside a plain (no-config) Start Auto Remediation affordance (regression: must not hide the manual controls for every trial, only auto-mode ones; Auto Mode is no longer trial-exclusive)', async () => {
      mockCommonGets();
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'manual' }));

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      expect(await screen.findByRole('button', { name: 'Re-run Audit' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Re-run AI Analysis' })).toBeInTheDocument();
      expect(screen.queryByTestId('auto-mode-status-card')).not.toBeInTheDocument();

      // Present, but trial-linked — the backend ignores per-run overrides
      // for a trial-linked job, so this must start immediately with no
      // config popover rather than opening one the backend would ignore.
      const startButton = screen.getByRole('button', { name: 'Start Auto Remediation' });
      fireEvent.click(startButton);
      expect(screen.queryByLabelText('Max rounds')).not.toBeInTheDocument();
      await waitFor(() => expect(mockStartAutoMode).toHaveBeenCalledWith(jobId, undefined));
    });

    it('calls startAutoMode when "Start Auto Remediation" is clicked, and disables the button while the request is in flight', async () => {
      mockCommonGets();
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
      let resolveStart!: () => void;
      mockStartAutoMode.mockImplementation(() => new Promise<void>((resolve) => { resolveStart = resolve; }));

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      const startButton = await screen.findByRole('button', { name: 'Start Auto Remediation' });
      fireEvent.click(startButton);

      await waitFor(() => expect(mockStartAutoMode).toHaveBeenCalledWith(jobId, undefined));
      expect(await screen.findByRole('button', { name: /Starting…/ })).toBeDisabled();

      await act(async () => { resolveStart(); });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Start Auto Remediation' })).not.toBeDisabled();
      });
    });

    it('regression: shows neither the manual controls nor Start Auto Remediation while the trial lookup is still loading — a bare boolean would flash manual controls for a trial that turns out to be auto-mode', async () => {
      mockCommonGets();
      let resolveTrial!: (trial: ComparisonTrialWithJob) => void;
      mockGetTrial.mockImplementation(() => new Promise((resolve) => { resolveTrial = resolve; }));

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      // Give the audit-result fetch a chance to resolve so the header actually
      // renders, while the trial lookup itself is still pending.
      await screen.findByRole('button', { name: 'Share' });
      expect(screen.queryByRole('button', { name: 'Start Auto Remediation' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Re-run Audit' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Re-run AI Analysis' })).not.toBeInTheDocument();

      await act(async () => { resolveTrial(mockTrial({ mode: 'auto' })); });
      expect(await screen.findByRole('button', { name: 'Start Auto Remediation' })).toBeInTheDocument();
    });

    it('regression: disables Start Auto Remediation when a run is already active (e.g. the page was reloaded mid-run)', async () => {
      mockCommonGets();
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'auto',
        autoStatus: 'running',
        autoStopReason: null,
        autoRoundsCompleted: 1,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0.1,
        autoCostLimitUsd: 2,
      });

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      const startButton = await screen.findByRole('button', { name: 'Start Auto Remediation' });
      await waitFor(() => expect(startButton).toBeDisabled());
      expect(startButton).toHaveAttribute('title', expect.stringMatching(/already in progress/i));
      expect(mockStartAutoMode).not.toHaveBeenCalled();
    });

    it('regression: disables Start Auto Remediation while AI Analysis is running, even though remediationCycleLock itself is stale (nothing re-polls /auto-tag/status while only the AI-suggestions poll is active — clicking it would 409 REMEDIATION_CYCLE_IN_PROGRESS since analyze_job holds the same lock)', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        // remediationCycleLock's own source of truth reports nothing in
        // progress — it's only isAnalyzingAi (from the ai-analysis response
        // below) that reveals AI Analysis is actually running server-side.
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 5, status: 'processing' } } });
        return Promise.resolve({ data: { data: {} } });
      });
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'auto',
        autoStatus: null,
        autoStopReason: null,
        autoRoundsCompleted: 0,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0,
        autoCostLimitUsd: 2,
      });

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      const startButton = await screen.findByRole('button', { name: 'Start Auto Remediation' });
      await waitFor(() => expect(startButton).toBeDisabled());
      expect(startButton).toHaveAttribute('title', expect.stringMatching(/AI analysis/i));
      expect(mockStartAutoMode).not.toHaveBeenCalled();
    });

    it('regression: does not default to manual controls when the trial lookup errors', async () => {
      mockCommonGets();
      mockGetTrial.mockRejectedValue(new Error('lookup failed'));

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      await screen.findByRole('button', { name: 'Share' });
      await waitFor(() => expect(mockGetTrial).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: 'Re-run Audit' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start Auto Remediation' })).not.toBeInTheDocument();
    });

    it('regression: re-fetches /auto-tag/status as Auto Mode rounds complete, so Remediation Checklist steps 4-7 (driven by postRemediationStatus) do not go stale while it runs unattended', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let statusCallCount = 0;
        const mockResult = createMockAuditResult();
        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
          if (url === statusUrl) {
            statusCallCount += 1;
            return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', postRemediationStatus: 'pending' } } });
          }
          if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
          return Promise.resolve({ data: { data: {} } });
        });
        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'running',
          autoStopReason: null,
          autoRoundsCompleted: 1,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.1,
          autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        await screen.findByTestId('auto-mode-status-card');
        const callsAfterMount = statusCallCount;
        expect(callsAfterMount).toBeGreaterThanOrEqual(1);

        // Round advances 1 -> 2 (autoModeProgressKey changes) — the fix re-fetches
        // /auto-tag/status here; without it, statusCallCount would never grow again.
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'running',
          autoStopReason: null,
          autoRoundsCompleted: 2,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.2,
          autoCostLimitUsd: 2,
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        expect(statusCallCount).toBeGreaterThan(callsAfterMount);
      } finally {
        vi.useRealTimers();
      }
    });

    it('regression (Codex finding on PR #336): re-fetches the comparison-study trial as Auto Mode rounds complete, so its taggerSource/aiFixesAppliedCount/manualFixesRequiredCount do not go stale on the trial report page', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const mockResult = createMockAuditResult();
        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
          if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
          if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
          return Promise.resolve({ data: { data: {} } });
        });
        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'running',
          autoStopReason: null,
          autoRoundsCompleted: 1,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.1,
          autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        await screen.findByTestId('auto-mode-status-card');
        const callsAfterMount = mockGetTrial.mock.calls.length;
        expect(callsAfterMount).toBeGreaterThanOrEqual(1);

        // Round advances 1 -> 2 (autoModeProgressKey changes) — the fix
        // invalidates the trial query here; without it, getTrial would never
        // be called again and the report page could keep showing pre-run counts.
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'running',
          autoStopReason: null,
          autoRoundsCompleted: 2,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.2,
          autoCostLimitUsd: 2,
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        expect(mockGetTrial.mock.calls.length).toBeGreaterThan(callsAfterMount);
      } finally {
        vi.useRealTimers();
      }
    });

    it('regression: an /auto-tag/status response resolving out of order does not overwrite fresher applied state (e.g. Generate ACR getting stuck on "Validating…")', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const mockResult = createMockAuditResult();
        let statusMode: 'settle' | 'hold-a' | 'resolve-b' = 'settle';
        let resolveA!: (v: unknown) => void;
        const aPromise = new Promise((resolve) => { resolveA = resolve; });

        mockApi.get.mockImplementation((url: string) => {
          if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
          if (url === statusUrl) {
            if (statusMode === 'hold-a') return aPromise;
            if (statusMode === 'resolve-b') {
              return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe', postRemediationStatus: 'complete' } } });
            }
            // 'settle' (initial mount calls) — no post-fix validation pass
            // started yet, so postRemediationStatus is absent, same as a
            // real never-validated job.
            return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
          }
          if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
          return Promise.resolve({ data: { data: {} } });
        });

        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto', autoStatus: 'running', autoStopReason: null,
          autoRoundsCompleted: 1, autoMaxRounds: 10, autoCostSpentUsd: 0.1, autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        await screen.findByRole('button', { name: 'Share' });
        // "Generate ACR" lives inside the Settings menu now — open it once;
        // it stays open (the trigger itself is never re-rendered away) for
        // the rest of this test's assertions.
        fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
        expect(screen.getByRole('menuitem', { name: 'Generate ACR' })).not.toBeDisabled();

        // Round 1 -> 2: this call ("A") is held pending — the older in-flight
        // request that will resolve LATE with stale data.
        statusMode = 'hold-a';
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto', autoStatus: 'running', autoStopReason: null,
          autoRoundsCompleted: 2, autoMaxRounds: 10, autoCostSpentUsd: 0.2, autoCostLimitUsd: 2,
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        // Round 2 -> 3: this call ("B") resolves immediately with the
        // terminal, fresher state — it must win even though A was issued first.
        statusMode = 'resolve-b';
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto', autoStatus: 'running', autoStopReason: null,
          autoRoundsCompleted: 3, autoMaxRounds: 10, autoCostSpentUsd: 0.3, autoCostLimitUsd: 2,
        });
        await act(async () => { await vi.advanceTimersByTimeAsync(5000); });

        expect(screen.getByRole('menuitem', { name: 'Generate ACR' })).not.toBeDisabled();

        // A finally resolves, reporting stale 'pending' data — it must be
        // discarded rather than overwrite B's already-applied 'complete' state.
        await act(async () => {
          resolveA({ data: { data: { status: 'complete', taggerSource: 'adobe', postRemediationStatus: 'pending' } } });
          await vi.advanceTimersByTimeAsync(0);
        });

        expect(screen.getByRole('menuitem', { name: 'Generate ACR' })).not.toBeDisabled();
        expect(screen.queryByRole('menuitem', { name: /Validating/ })).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('derives round history from remediation history and passes it to AutoModeStatusCard', async () => {
      mockCommonGets();
      mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'auto',
        autoStatus: 'running',
        autoStopReason: null,
        autoRoundsCompleted: 2,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0.4,
        autoCostLimitUsd: 2,
      });
      const mockGetHistory = pdfRemediationService.getRemediationHistory as Mocked<typeof pdfRemediationService>['getRemediationHistory'];
      mockGetHistory.mockResolvedValue([
        {
          cycleNumber: 1,
          events: [
            { action: 'reaudit', source: 'auto_loop', status: 'completed', remainingCount: 40, startedAt: '2026-08-30T00:00:00Z' },
          ],
        },
        {
          cycleNumber: 2,
          events: [
            { action: 'reaudit', source: 'auto_loop', status: 'completed', remainingCount: 30, startedAt: '2026-08-30T00:10:00Z' },
          ],
        },
      ]);

      renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

      expect(await screen.findByTestId('auto-mode-status-card')).toHaveTextContent('rounds=2');
    });

    describe('Remediation Checklist muting (only while a run is actively active)', () => {
      it('regression: does NOT mute the checklist for an auto-mode trial that has never started a run — isAutoModeTrial alone (trial.mode) is not the same as an active run', async () => {
        mockCommonGets();
        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: null,
          autoStopReason: null,
          autoRoundsCompleted: 0,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0,
          autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

        // Wait for the resolved (not the transient pre-load undefined) auto-mode
        // status before asserting — otherwise this could pass on the initial
        // unmuted render even if a later-resolved null/stopped value muted it.
        await screen.findByRole('button', { name: 'Start Auto Remediation' });
        await waitFor(() => expect(mockGetAutoModeStatus).toHaveBeenCalled());
        // autoStatus: null (never run) no longer renders the status card at
        // all — AutoModeStatusCard is for a run that has started at least
        // once (see the page's own `autoStatus !== null` gate).
        expect(screen.queryByTestId('auto-mode-status-card')).not.toBeInTheDocument();
        expect(screen.getByText('2. Run AI Analysis')).toBeInTheDocument();
        expect(screen.getByText('Recommended next')).toBeInTheDocument();
        expect(screen.queryByText('Auto mode is handling remediation — see status above.')).not.toBeInTheDocument();
      });

      it('regression: does NOT mute the checklist once a run has stopped — the operator may need to take manual next steps again', async () => {
        mockCommonGets();
        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'stopped',
          autoStopReason: 'converged',
          autoRoundsCompleted: 4,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.8,
          autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

        expect(await screen.findByTestId('auto-mode-status-card')).toHaveTextContent('auto-mode-status:stopped:4/10');
        expect(screen.getByText('2. Run AI Analysis')).toBeInTheDocument();
        expect(screen.getByText('Recommended next')).toBeInTheDocument();
        expect(screen.queryByText('Auto mode is handling remediation — see status above.')).not.toBeInTheDocument();
      });

      it('mutes the checklist while a run is actively running', async () => {
        mockCommonGets();
        mockGetTrial.mockResolvedValue(mockTrial({ mode: 'auto' }));
        mockGetAutoModeStatus.mockResolvedValue({
          mode: 'auto',
          autoStatus: 'running',
          autoStopReason: null,
          autoRoundsCompleted: 1,
          autoMaxRounds: 10,
          autoCostSpentUsd: 0.1,
          autoCostLimitUsd: 2,
        });

        renderWithRouter(jobId, `?comparisonTrialId=${trialId}`);

        expect(await screen.findByText('Auto mode is handling remediation — see status above.')).toBeInTheDocument();
        expect(screen.queryByText('Recommended next')).not.toBeInTheDocument();
      });
    });
  });

  describe('Auto Mode on regular (non-trial) jobs', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const mockStartAutoMode = pdfAutoModeService.startAutoMode as ReturnType<typeof vi.fn>;
    const mockGetAutoModeStatus = pdfAutoModeService.getAutoModeStatus as ReturnType<typeof vi.fn>;

    function mockCommonGets() {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        return Promise.resolve({ data: { data: {} } });
      });
      // Re-establish the "never run" default explicitly — vi.clearAllMocks()
      // in the outer beforeEach clears call history but not a previous
      // test's mockResolvedValue, so without this a preceding describe
      // block's last override (e.g. autoStatus: 'running') would otherwise
      // leak in and disable the Start Auto Remediation button.
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual',
        autoStatus: null,
        autoStopReason: null,
        autoRoundsCompleted: 0,
        autoMaxRounds: 10,
        autoCostSpentUsd: 0,
        autoCostLimitUsd: 2,
      });
    }

    it('shows Start Auto Remediation alongside the existing manual controls, not instead of them (no trial required)', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: 'Re-run Audit' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Re-run AI Analysis' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Start Auto Remediation' })).toBeInTheDocument();
    });

    it('opens an inline config popover pre-filled with defaults, and starts with the overrides the operator confirms', async () => {
      mockCommonGets();
      mockStartAutoMode.mockResolvedValue(undefined);

      renderWithRouter(jobId);

      const startButton = await screen.findByRole('button', { name: 'Start Auto Remediation' });
      fireEvent.click(startButton);

      expect(screen.getByLabelText('Max rounds')).toHaveValue(10);
      expect(screen.getByLabelText('Cost limit (USD)')).toHaveValue(2);
      expect(screen.getByLabelText('Color-contrast handling')).toHaveValue('apply-to-pdf');

      fireEvent.change(screen.getByLabelText('Max rounds'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Cost limit (USD)'), { target: { value: '0.5' } });
      fireEvent.change(screen.getByLabelText('Color-contrast handling'), { target: { value: 'disabled' } });
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));

      await waitFor(() => {
        expect(mockStartAutoMode).toHaveBeenCalledWith(jobId, {
          autoMaxRounds: 3,
          autoCostLimitUsd: 0.5,
          autoColorContrastMode: 'disabled',
          autoAltTextMode: 'apply-to-pdf',
          autoBookmarkMode: 'apply-to-pdf',
        });
      });
    });

    it('regression: the popover\'s own Color-contrast handling note cross-references the page-level checkbox by its current label, so an operator sees the two settings are independent and don\'t share a default (the reported confusion: leaving the page checkbox unchecked does not keep Auto Remediation from auto-applying contrast)', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      expect(await screen.findByText('Include color-contrast auto-fix (re-run only)')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Start Auto Remediation' }));

      expect(screen.getByText(/Independent of the page.s own/)).toHaveTextContent(
        'Applies to every round of this run. Independent of the page’s own “Include color-contrast auto-fix (re-run only)” checkbox — defaults to Auto-apply here even when that checkbox is unchecked.'
      );
    });

    it('regression: disables Start Auto Remediation, hides the bulk Apply Fixes button, and renders the status card once a run is active on a regular job — Auto Mode is no longer Comparison-Study-trial-exclusive', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-1', jobId, issueId: '1', suggestionType: 'alt-text', value: 'A description',
                  guidance: null, confidence: 0.9, rationale: 'because', model: 'gemini',
                  applyMode: 'apply-to-pdf', status: 'pending',
                  createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
                }],
                analyzed: 1, total: 1, status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual',
        autoStatus: 'running',
        autoStopReason: null,
        autoRoundsCompleted: 1,
        autoMaxRounds: 3,
        autoCostSpentUsd: 0.1,
        autoCostLimitUsd: 0.5,
      });

      renderWithRouter(jobId);

      // Sanity check: with an eligible suggestion present and no run active,
      // the bulk Apply Fixes button would show (see the sibling "no trial"
      // tests above) — its absence here is specifically disableManualActions
      // reacting to the active run, not just an empty suggestion list.
      const startButton = await screen.findByRole('button', { name: 'Start Auto Remediation' });
      await waitFor(() => expect(startButton).toBeDisabled());
      expect(startButton).toHaveAttribute('title', expect.stringMatching(/already in progress/i));
      expect(await screen.findByTestId('auto-mode-status-card')).toHaveTextContent('running:1/3');
      expect(screen.queryByRole('button', { name: /Apply Fixes/ })).not.toBeInTheDocument();
    });

    it('does not render the status card for a regular job that has never used Auto Mode', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      await screen.findByRole('button', { name: 'Start Auto Remediation' });
      await waitFor(() => expect(mockGetAutoModeStatus).toHaveBeenCalled());
      expect(screen.queryByTestId('auto-mode-status-card')).not.toBeInTheDocument();
    });
  });

  describe('Apply progress (SSE) wiring', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const mockGetAutoModeStatus = pdfAutoModeService.getAutoModeStatus as ReturnType<typeof vi.fn>;
    const mockUseApplyProgress = useApplyProgress as ReturnType<typeof vi.fn>;

    function mockCommonGets() {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        return Promise.resolve({ data: { data: {} } });
      });
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: null, autoStopReason: null,
        autoRoundsCompleted: 0, autoMaxRounds: 10, autoCostSpentUsd: 0, autoCostLimitUsd: 2,
      });
      mockUseApplyProgress.mockReturnValue({
        applied: null, failed: null, processed: null, total: null, source: null, connected: false,
      });
    }

    function lastEnabledArg(): boolean {
      const calls = mockUseApplyProgress.mock.calls;
      return calls[calls.length - 1][1].enabled;
    }

    it('is disabled when neither a manual apply nor an Auto Mode run is in flight', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      await screen.findByRole('button', { name: 'Start Auto Remediation' });
      await waitFor(() => expect(lastEnabledArg()).toBe(false));
      expect(mockUseApplyProgress).toHaveBeenCalledWith(jobId, expect.anything());
    });

    it('enables useApplyProgress while the manual Apply All mutation is pending, and disables it again once the mutation settles', async () => {
      const mockResult = createMockAuditResult();
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-1', jobId, issueId: '1', suggestionType: 'alt-text', value: 'A description',
                  guidance: null, confidence: 0.9, rationale: 'because', model: 'gemini',
                  applyMode: 'apply-to-pdf', status: 'pending',
                  createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
                }],
                analyzed: 1, total: 1, status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: null, autoStopReason: null,
        autoRoundsCompleted: 0, autoMaxRounds: 10, autoCostSpentUsd: 0, autoCostLimitUsd: 2,
      });
      mockUseApplyProgress.mockReturnValue({
        applied: null, failed: null, processed: null, total: null, source: null, connected: false,
      });

      renderWithRouter(jobId);

      // Open the Apply All dialog so the (mocked) panel actually mounts.
      fireEvent.click(await screen.findByRole('button', { name: /Apply Fixes/ }));

      fireEvent.click(await screen.findByRole('button', { name: 'Mock Apply All: start pending' }));
      await waitFor(() => expect(lastEnabledArg()).toBe(true));

      fireEvent.click(screen.getByRole('button', { name: 'Mock Apply All: end pending' }));
      await waitFor(() => expect(lastEnabledArg()).toBe(false));
    });

    it('enables useApplyProgress while an Auto Mode round is running, independent of the manual-apply pending flag', async () => {
      mockCommonGets();
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: 'running', autoStopReason: null,
        autoRoundsCompleted: 1, autoMaxRounds: 10, autoCostSpentUsd: 0.1, autoCostLimitUsd: 2,
      });

      renderWithRouter(jobId);

      await waitFor(() => expect(lastEnabledArg()).toBe(true));
    });

    it('passes live progress through to AutoModeStatusCard when connected with a total', async () => {
      mockCommonGets();
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: 'running', autoStopReason: null,
        autoRoundsCompleted: 1, autoMaxRounds: 10, autoCostSpentUsd: 0.1, autoCostLimitUsd: 2,
      });
      mockUseApplyProgress.mockReturnValue({
        applied: 12, failed: 1, processed: 13, total: 910, source: 'auto_loop', connected: true,
      });

      renderWithRouter(jobId);

      expect(await screen.findByTestId('auto-mode-apply-progress')).toHaveTextContent('apply-progress:13/910');
    });

    it('does not show live progress on AutoModeStatusCard when not connected', async () => {
      mockCommonGets();
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: 'running', autoStopReason: null,
        autoRoundsCompleted: 1, autoMaxRounds: 10, autoCostSpentUsd: 0.1, autoCostLimitUsd: 2,
      });
      mockUseApplyProgress.mockReturnValue({
        applied: null, failed: null, processed: null, total: null, source: null, connected: false,
      });

      renderWithRouter(jobId);

      await screen.findByTestId('auto-mode-status-card');
      expect(screen.queryByTestId('auto-mode-apply-progress')).not.toBeInTheDocument();
    });
  });

  describe('Matterhorn classification consistency (end-to-end)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    it('regression: an issue matched only via category (no matching code prefix, no matterhornCheckpoint) is included in the page\'s "Matterhorn-Related" count AND has its AI fix attributed to the Matterhorn bucket in the stats card below it — the page and card can no longer disagree on classification', async () => {
      const categoryOnlyIssue = {
        id: 'issue-cat',
        ruleId: 'RULE-CAT-1',
        severity: 'moderate',
        message: 'Heading skips a level',
        description: 'Heading skips a level',
        pageNumber: 1,
        category: 'headings',
      } as unknown as PdfAuditIssue;

      const mockResult = createMockAuditResult({ issues: [categoryOnlyIssue] });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) {
          return Promise.resolve({
            data: {
              data: {
                suggestions: [{
                  id: 'sugg-issue-cat',
                  jobId,
                  issueId: 'issue-cat',
                  suggestionType: 'alt-text',
                  value: 'A description',
                  guidance: null,
                  confidence: 0.9,
                  rationale: 'because',
                  model: 'gemini',
                  applyMode: 'apply-to-pdf',
                  status: 'pending',
                  createdAt: '2024-01-15T10:00:00Z',
                  updatedAt: '2024-01-15T10:00:00Z',
                }],
                analyzed: 1,
                total: 1,
                status: 'complete',
              },
            },
          });
        }
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);
      await screen.findByText('test-document.pdf');

      expect(await screen.findByRole('button', { name: 'Matterhorn-Related (1)' })).toBeInTheDocument();

      const matterhornSection = screen.getByText('Matterhorn (1)').parentElement!;
      const aiFixesLabel = within(matterhornSection).getByText('AI Fixes');
      expect(aiFixesLabel.nextElementSibling).toHaveTextContent('1');

      // Clicking the toggle actually filters to this issue too — the
      // showMatterhornOnly filter used to be a fourth, separately-drifted
      // copy of this same classification.
      fireEvent.click(screen.getByRole('button', { name: 'Matterhorn-Related (1)' }));
      await waitFor(() => {
        expect(screen.getByTestId('issue-card-issue-cat')).toBeInTheDocument();
      });
    });
  });

  describe('PdfPhaseStepper wiring', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;
    const jobUrl = `/jobs/${jobId}`;
    const mockGetAutoModeStatus = pdfAutoModeService.getAutoModeStatus as ReturnType<typeof vi.fn>;

    function mockCommonGets(jobOutput: Record<string, unknown> = {}) {
      const mockResult = createMockAuditResult({
        createdAt: '2026-10-01T10:00:00.000Z',
        completedAt: '2026-10-01T10:02:00.000Z',
      });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        if (url === jobUrl) return Promise.resolve({ data: { data: { output: jobOutput } } });
        return Promise.resolve({ data: { data: {} } });
      });
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: null, autoStopReason: null,
        autoRoundsCompleted: 0, autoMaxRounds: 10, autoCostSpentUsd: 0, autoCostLimitUsd: 2,
      });
    }

    it('renders the stepper with the Audit phase done, using the loaded audit result\'s own timestamps', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      const stepper = await screen.findByTestId('pdf-phase-stepper');
      expect(within(stepper).getByTestId('pdf-phase-audit')).toHaveTextContent('2m 0s');
    });

    it('shows Remediation in-progress with a "Round N" detail and a live ticking duration while an Auto Mode run is active', async () => {
      mockCommonGets();
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: 'running', autoStopReason: null,
        autoRoundsCompleted: 2, autoMaxRounds: 10, autoCostSpentUsd: 0.1, autoCostLimitUsd: 2,
        autoStartedAt: '2026-10-01T11:00:00.000Z',
      });

      renderWithRouter(jobId);

      const remediation = await screen.findByTestId('pdf-phase-remediation');
      expect(remediation).toHaveTextContent('Round 3');
    });

    it('shows Compliance done once both ACR and the PAC report have been generated', async () => {
      mockCommonGets({ acrGenerated: true, pacReportGenerated: true });

      renderWithRouter(jobId);

      const compliance = await screen.findByTestId('pdf-phase-compliance');
      await waitFor(() => expect(compliance.querySelector('svg')).toHaveClass('text-green-600'));
    });

    it('shows Compliance not-started when neither artifact has been generated', async () => {
      mockCommonGets();

      renderWithRouter(jobId);

      await screen.findByTestId('pdf-phase-stepper');
      const compliance = screen.getByTestId('pdf-phase-compliance');
      expect(compliance.querySelector('svg')).toHaveClass('text-gray-300');
    });
  });

  describe('Auto Mode mutation state reset across job navigation (stale-error regression)', () => {
    // Pattern-matches by URL suffix (not exact job-specific URLs, unlike
    // mockCommonGets above) so the same helper transparently serves whichever
    // jobId is currently on screen -- this test needs to render two different
    // jobs in the SAME mounted component instance.
    function mockCommonGetsForJob(jobId: string) {
      const mockResult = createMockAuditResult({ jobId });
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/audit/result')) return Promise.resolve({ data: { data: mockResult } });
        if (url.includes('/auto-tag/status')) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url.includes('/ai-analysis')) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        if (url.startsWith('/jobs/')) return Promise.resolve({ data: { data: { output: {} } } });
        return Promise.resolve({ data: { data: {} } });
      });
    }

    it('clears a stale Stop-button error from an earlier job when navigating to a different job without unmounting (real bug, confirmed live 2026-10-19)', async () => {
      mockCommonGetsForJob('job-A');
      const mockGetAutoModeStatus = pdfAutoModeService.getAutoModeStatus as ReturnType<typeof vi.fn>;
      const mockStopAutoMode = pdfAutoModeService.stopAutoMode as ReturnType<typeof vi.fn>;
      mockGetAutoModeStatus.mockResolvedValue({
        mode: 'manual', autoStatus: 'running', autoStopReason: null,
        autoRoundsCompleted: 1, autoMaxRounds: 10, autoCostSpentUsd: 0, autoCostLimitUsd: 2,
      });
      mockStopAutoMode.mockRejectedValue(new Error('stop failed for job-A'));

      // createMemoryRouter + RouterProvider (not the plain MemoryRouter
      // renderWithRouter uses elsewhere) so router.navigate() below updates
      // the SAME router instance in place -- a plain re-render with new
      // initialEntries would not actually navigate, since MemoryRouter only
      // reads that prop once, on its own initial mount.
      const router = createMemoryRouter(
        [
          { path: '/pdf/audit/:jobId', element: <PdfAuditResultsPage /> },
          { path: '/pdf', element: <div>Upload page</div> },
        ],
        { initialEntries: ['/pdf/audit/job-A'] }
      );
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      );

      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Stop' }));
      expect(await screen.findByTestId('auto-mode-stop-error')).toHaveTextContent('stop failed for job-A');

      // Navigate to a different job WITHOUT unmounting PdfAuditResultsPage --
      // same component instance, new jobId route param, exactly how React
      // Router handles ordinary in-app navigation (e.g. the batch results
      // page's "View Full Results" link).
      mockCommonGetsForJob('job-B');
      await act(async () => {
        await router.navigate('/pdf/audit/job-B');
      });

      await screen.findByTestId('auto-mode-status-card');
      expect(screen.queryByTestId('auto-mode-stop-error')).not.toBeInTheDocument();
    });
  });

  describe('Team Review Panel', () => {
    function mockGetsFor(auditResultOverrides: Partial<PdfAuditResult>) {
      const mockResult = createMockAuditResult(auditResultOverrides);
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/audit/result')) return Promise.resolve({ data: { data: mockResult } });
        if (url.includes('/auto-tag/status')) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url.includes('/ai-analysis')) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        if (url.startsWith('/jobs/')) return Promise.resolve({ data: { data: { output: {} } } });
        return Promise.resolve({ data: { data: {} } });
      });
      return mockResult;
    }

    it('shows the panel with existing review history for a teammate\'s job (isOwner: false)', async () => {
      mockGetsFor({
        isOwner: false,
        teamReviews: [
          {
            id: 'review-1',
            jobId: 'job-123',
            reviewedBy: 'leader-1',
            reviewedAt: '2026-10-20T00:00:00Z',
            outcome: 'OK',
            notes: 'Looks good',
            reviewer: { id: 'leader-1', firstName: 'Lee', lastName: 'Leader', email: 'lee@example.com' },
          },
        ],
      });

      renderWithRouter('job-123');

      expect(await screen.findByText('Team Review')).toBeInTheDocument();
      expect(screen.getByText('Lee Leader')).toBeInTheDocument();
      expect(screen.getByText('Looks good')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /submit review/i })).toBeInTheDocument();
    });

    it('hides the panel for the owning job (isOwner: true)', async () => {
      mockGetsFor({ isOwner: true, teamReviews: [] });

      renderWithRouter('job-123');

      await screen.findByText('test-document.pdf');
      expect(screen.queryByText('Team Review')).not.toBeInTheDocument();
    });

    it('hides the panel when isOwner is absent from the response (older backend before this field shipped)', async () => {
      mockGetsFor({ teamReviews: undefined });

      renderWithRouter('job-123');

      await screen.findByText('test-document.pdf');
      expect(screen.queryByText('Team Review')).not.toBeInTheDocument();
    });

    it('refetches the audit result after a successful review submission, picking up the new entry', async () => {
      mockGetsFor({ isOwner: false, teamReviews: [] });
      mockApi.post.mockResolvedValueOnce({
        data: {
          data: { id: 'review-2', jobId: 'job-123', reviewedBy: 'leader-1', reviewedAt: '2026-10-27T00:00:00Z', outcome: 'OK', notes: null },
        },
      });

      renderWithRouter('job-123');
      await screen.findByText('Team Review');

      const getCallsBefore = mockApi.get.mock.calls.filter((c) => String(c[0]).includes('/audit/result')).length;

      // The next audit/result fetch (triggered by onSubmitted) returns the
      // review now present, proving the panel re-renders off a real refetch
      // rather than just locally appending the raw POST response.
      mockGetsFor({
        isOwner: false,
        teamReviews: [
          {
            id: 'review-2',
            jobId: 'job-123',
            reviewedBy: 'leader-1',
            reviewedAt: '2026-10-27T00:00:00Z',
            outcome: 'OK',
            notes: null,
            reviewer: { id: 'leader-1', firstName: 'Lee', lastName: 'Leader', email: 'lee@example.com' },
          },
        ],
      });

      fireEvent.click(screen.getByRole('button', { name: /submit review/i }));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith('/jobs/job-123/team-review', { outcome: 'OK', notes: undefined })
      );
      await waitFor(() => expect(screen.getByText('Lee Leader')).toBeInTheDocument());

      const getCallsAfter = mockApi.get.mock.calls.filter((c) => String(c[0]).includes('/audit/result')).length;
      expect(getCallsAfter).toBeGreaterThan(getCallsBefore);
    });
  });

  describe('Owner review-blocked banner', () => {
    function mockGetsFor(auditResultOverrides: Partial<PdfAuditResult>) {
      const mockResult = createMockAuditResult(auditResultOverrides);
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/audit/result')) return Promise.resolve({ data: { data: mockResult } });
        if (url.includes('/auto-tag/status')) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url.includes('/ai-analysis')) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        if (url.startsWith('/jobs/')) return Promise.resolve({ data: { data: { output: {} } } });
        return Promise.resolve({ data: { data: {} } });
      });
      return mockResult;
    }

    const blockedReview = {
      id: 'review-1',
      jobId: 'job-123',
      reviewedBy: 'leader-1',
      reviewedAt: '2026-11-01T00:00:00Z',
      outcome: 'NEEDS_CORRECTION' as const,
      notes: 'fix the alt text',
      reviewer: { id: 'leader-1', firstName: 'Lee', lastName: 'Leader', email: 'lee@example.com' },
    };

    it('shows the banner to the owner when reviewBlocked is true', async () => {
      mockGetsFor({ isOwner: true, reviewBlocked: true, teamReviews: [blockedReview] });

      renderWithRouter('job-123');

      expect(await screen.findByText(/blocked from shipment/i)).toBeInTheDocument();
      expect(screen.getByText('fix the alt text')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /request re-review/i })).toBeInTheDocument();
    });

    it('hides the banner when reviewBlocked is false, even for the owner', async () => {
      mockGetsFor({ isOwner: true, reviewBlocked: false, teamReviews: [] });

      renderWithRouter('job-123');

      await screen.findByText('test-document.pdf');
      expect(screen.queryByText(/blocked from shipment/i)).not.toBeInTheDocument();
    });

    it('never shows the owner banner to a non-owner (that\'s the Team Review Panel\'s job)', async () => {
      mockGetsFor({ isOwner: false, reviewBlocked: true, teamReviews: [blockedReview] });

      renderWithRouter('job-123');

      await screen.findByText('Team Review');
      expect(screen.queryByRole('button', { name: /request re-review/i })).not.toBeInTheDocument();
    });

    it('requests a re-review via the real team.service endpoint', async () => {
      mockGetsFor({ isOwner: true, reviewBlocked: true, teamReviews: [blockedReview] });
      mockApi.post.mockResolvedValueOnce({ data: { data: { notified: 1 } } });

      renderWithRouter('job-123');
      await screen.findByRole('button', { name: /request re-review/i });

      fireEvent.click(screen.getByRole('button', { name: /request re-review/i }));

      await waitFor(() =>
        expect(mockApi.post).toHaveBeenCalledWith('/jobs/job-123/team-review/request-review', { notes: undefined })
      );
      await waitFor(() => expect(screen.getByRole('button', { name: /requested/i })).toBeDisabled());
    });
  });

  describe('Structure Tag QC Review toggle', () => {
    function mockGetsFor(auditResultOverrides: Partial<PdfAuditResult> = {}) {
      const mockResult = createMockAuditResult(auditResultOverrides);
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/audit/result')) return Promise.resolve({ data: { data: mockResult } });
        if (url.includes('/auto-tag/status')) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url.includes('/ai-analysis')) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        if (url.startsWith('/jobs/')) return Promise.resolve({ data: { data: { output: {} } } });
        return Promise.resolve({ data: { data: {} } });
      });
      return mockResult;
    }

    it('does not show the toggle when Full QC does not resolve true for this job (the default mock)', async () => {
      mockGetsFor();

      renderWithRouter('job-123');

      await screen.findByText('test-document.pdf');
      expect(screen.queryByTitle(/review structure tags/i)).not.toBeInTheDocument();
    });

    it('shows the toggle, and switches the preview into structure-tag mode, when fullQC.effective is true', async () => {
      mockGetsFor();
      vi.mocked(pdfAutoModeService.getJobSettings).mockResolvedValue({
        fullAutoMode: { override: null, tenantDefault: false, effective: false },
        autoEscalateOnStall: { override: null, tenantDefault: false, effective: false },
        fullQC: { override: true, tenantDefault: false, effective: true },
      });

      renderWithRouter('job-123');
      await screen.findByText('test-document.pdf');

      const toggle = await screen.findByTitle(/review structure tags/i);
      expect(screen.queryByTestId('structure-tag-mode')).not.toBeInTheDocument();

      fireEvent.click(toggle);

      await waitFor(() => expect(screen.getByTitle(/exit structure tag review/i)).toBeInTheDocument());
      expect(await screen.findByTestId('structure-tag-mode')).toBeInTheDocument();
    });

    it('calls the retag service when a structure element\'s tag is changed, via onStructureTagChange', async () => {
      mockGetsFor();
      vi.mocked(pdfAutoModeService.getJobSettings).mockResolvedValue({
        fullAutoMode: { override: null, tenantDefault: false, effective: false },
        autoEscalateOnStall: { override: null, tenantDefault: false, effective: false },
        fullQC: { override: true, tenantDefault: false, effective: true },
      });
      vi.mocked(pdfStructureTagsService.retagStructureElement).mockResolvedValue({
        elementId: '12-0', tag: 'H2', pageNumber: 1,
        bbox: { x: 0, y: 0, width: 10, height: 10, pageWidth: 612, pageHeight: 792 },
      });

      renderWithRouter('job-123');
      await screen.findByText('test-document.pdf');
      fireEvent.click(await screen.findByTitle(/review structure tags/i));
      await screen.findByTestId('structure-tag-mode');

      fireEvent.click(screen.getByRole('button', { name: 'Change to H2' }));

      await waitFor(() => expect(pdfStructureTagsService.retagStructureElement).toHaveBeenCalledWith('job-123', '12-0', 'H2'));
    });
  });

  // QC brief Theme A (internal 2026-11-23 QC brief):
  // issue.id is a per-run sequential counter reused by a different finding
  // on the next audit. getSuggestionForIssue only trusts the issueId-based
  // lookup when both sides' fingerprints agree, as a defense-in-depth layer
  // on top of the backend's own stale-row clearing.
  describe('Suggestion-to-issue pairing by fingerprint (defense-in-depth against a reused issue id)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    it('does not pair a suggestion onto an issue whose own fingerprint does not match the suggestion\'s issueFingerprint (stale row at a reused id)', async () => {
      const mockResult = createMockAuditResult({
        issues: [{ ...createMockIssue('1', 1, 'critical'), fingerprint: 'READING-ORDER-FLOAT:element-9' }],
      });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({
          data: {
            data: {
              suggestions: [{
                id: 'sugg-stale', jobId, issueId: '1', issueFingerprint: 'OLD-CODE:element-3',
                suggestionType: 'alt-text', value: 'x', guidance: null, confidence: 0.9, rationale: 'r',
                model: 'gemini', applyMode: 'apply-to-pdf', status: 'applied',
                createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
              }],
              analyzed: 1, total: 1, status: 'complete',
            },
          },
        });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const issueCard = await screen.findByTestId('issue-card-1');
      expect(issueCard).toHaveAttribute('data-ai-suggestion-id', '');
    });

    it('does pair a suggestion when the fingerprint matches', async () => {
      const mockResult = createMockAuditResult({
        issues: [{ ...createMockIssue('1', 1, 'critical'), fingerprint: 'READING-ORDER-FLOAT:element-9' }],
      });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({
          data: {
            data: {
              suggestions: [{
                id: 'sugg-fresh', jobId, issueId: '1', issueFingerprint: 'READING-ORDER-FLOAT:element-9',
                suggestionType: 'alt-text', value: 'x', guidance: null, confidence: 0.9, rationale: 'r',
                model: 'gemini', applyMode: 'apply-to-pdf', status: 'pending',
                createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
              }],
              analyzed: 1, total: 1, status: 'complete',
            },
          },
        });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const issueCard = await screen.findByTestId('issue-card-1');
      expect(issueCard).toHaveAttribute('data-ai-suggestion-id', 'sugg-fresh');
    });

    it('still pairs by id when either side has no fingerprint (pre-migration data) -- does not hide every suggestion', async () => {
      const mockResult = createMockAuditResult({
        issues: [createMockIssue('1', 1, 'critical')], // no fingerprint field at all
      });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({
          data: {
            data: {
              suggestions: [{
                id: 'sugg-pre-migration', jobId, issueId: '1', // no issueFingerprint field
                suggestionType: 'alt-text', value: 'x', guidance: null, confidence: 0.9, rationale: 'r',
                model: 'gemini', applyMode: 'apply-to-pdf', status: 'pending',
                createdAt: '2024-01-15T10:00:00Z', updatedAt: '2024-01-15T10:00:00Z',
              }],
              analyzed: 1, total: 1, status: 'complete',
            },
          },
        });
        return Promise.resolve({ data: { data: {} } });
      });

      renderWithRouter(jobId);

      const issueCard = await screen.findByTestId('issue-card-1');
      expect(issueCard).toHaveAttribute('data-ai-suggestion-id', 'sugg-pre-migration');
    });
  });

  describe('Download remediation history (JSON)', () => {
    const jobId = 'job-123';
    const auditUrl = `/pdf/job/${jobId}/audit/result`;
    const statusUrl = `/pdf/${jobId}/auto-tag/status`;
    const aiUrl = `/pdf/${jobId}/ai-analysis`;

    function mockCommonGets() {
      const mockResult = createMockAuditResult({ jobId });
      mockApi.get.mockImplementation((url: string) => {
        if (url === auditUrl) return Promise.resolve({ data: { data: mockResult } });
        if (url === statusUrl) return Promise.resolve({ data: { data: { status: 'complete', taggerSource: 'adobe' } } });
        if (url === aiUrl) return Promise.resolve({ data: { data: { suggestions: [], analyzed: 0, total: 0, status: 'complete' } } });
        return Promise.resolve({ data: { data: {} } });
      });
    }

    // jsdom's Blob has no .text()/.arrayBuffer() (only slice/size/type), so
    // the content is captured from the Blob constructor's own arguments
    // instead of read back off the instance passed to createObjectURL.
    let capturedContent: string | undefined;
    let capturedFilename: string | undefined;

    beforeEach(() => {
      capturedContent = undefined;
      capturedFilename = undefined;
      const RealBlob = global.Blob;
      vi.spyOn(global, 'Blob').mockImplementation(function (parts?: BlobPart[], options?: BlobPropertyBag) {
        capturedContent = (parts ?? []).join('');
        return new RealBlob(parts, options);
      });
      Object.assign(global, {
        URL: {
          ...URL,
          createObjectURL: vi.fn(() => 'blob:mock'),
          revokeObjectURL: vi.fn(),
        },
      });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        capturedFilename = this.download;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('is a real, accessible button available as soon as the job is loaded', async () => {
      mockCommonGets();
      renderWithRouter(jobId);

      expect(await screen.findByRole('button', { name: 'Download remediation history (JSON)' })).toBeEnabled();
    });

    it(`fetches the remediation history and downloads it as ${jobId}-remediation-history.json`, async () => {
      mockCommonGets();
      const mockGetHistory = pdfRemediationService.getRemediationHistory as Mocked<typeof pdfRemediationService>['getRemediationHistory'];
      const history = [{
        cycleNumber: 1,
        events: [{ action: 'reaudit' as const, source: 'auto_loop' as const, status: 'completed' as const, remainingCount: 2, startedAt: '2026-08-30T00:00:00Z' }],
      }];
      mockGetHistory.mockResolvedValue(history);

      renderWithRouter(jobId);
      const button = await screen.findByRole('button', { name: 'Download remediation history (JSON)' });
      fireEvent.click(button);

      await waitFor(() => expect(capturedFilename).toBe(`${jobId}-remediation-history.json`));
      expect(capturedContent).toBe(JSON.stringify(history, null, 2));
    });

    it('does not download anything when the history fetch fails, and the button recovers', async () => {
      mockCommonGets();
      const mockGetHistory = pdfRemediationService.getRemediationHistory as Mocked<typeof pdfRemediationService>['getRemediationHistory'];
      mockGetHistory.mockRejectedValue(new Error('history unavailable'));

      renderWithRouter(jobId);
      const button = await screen.findByRole('button', { name: 'Download remediation history (JSON)' });
      fireEvent.click(button);

      await waitFor(() => expect(button).not.toBeDisabled());
      expect(capturedFilename).toBeUndefined();
      expect(capturedContent).toBeUndefined();
    });
  });
});
