import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { PacReportModal } from './PacReportModal';
import {
  getPacReport,
  runLivePacCheck,
  getAxes4QuotaStatus,
  getJobExternalPacReport,
  uploadJobExternalPacReportFile,
  confirmJobExternalPacReportUpload,
  deleteJobExternalPacReport,
  getJobPacWcagReport,
  uploadJobPacWcagReportFile,
  confirmJobPacWcagReportUpload,
  deleteJobPacWcagReport,
} from '../../services/pac-report.service';
import type { PacReport, Axes4LiveResult, Axes4QuotaStatus, JobExternalPacReport, JobExternalPacWcagReport } from '../../services/pac-report.service';
import { PAC_CATEGORIES, type PacCategoryCount } from '../../types/pacCategories';

function buildCategories(overrides: Partial<Record<string, Partial<PacCategoryCount>>> = {}): PacCategoryCount[] {
  return PAC_CATEGORIES.map(({ key }) => ({
    key,
    passed: 0,
    warned: 0,
    failed: 0,
    ...overrides[key],
  }));
}

vi.mock('../../services/pac-report.service', async () => {
  const actual = await vi.importActual<typeof import('../../services/pac-report.service')>(
    '../../services/pac-report.service'
  );
  return {
    ...actual,
    getPacReport: vi.fn(),
    runLivePacCheck: vi.fn(),
    getAxes4QuotaStatus: vi.fn(),
    getJobExternalPacReport: vi.fn(),
    uploadJobExternalPacReportFile: vi.fn(),
    confirmJobExternalPacReportUpload: vi.fn(),
    deleteJobExternalPacReport: vi.fn(),
    getJobPacWcagReport: vi.fn(),
    uploadJobPacWcagReportFile: vi.fn(),
    confirmJobPacWcagReportUpload: vi.fn(),
    deleteJobPacWcagReport: vi.fn(),
  };
});

const mockGetPacReport = getPacReport as unknown as ReturnType<typeof vi.fn>;
const mockRunLivePacCheck = runLivePacCheck as unknown as ReturnType<typeof vi.fn>;
const mockGetAxes4QuotaStatus = getAxes4QuotaStatus as unknown as ReturnType<typeof vi.fn>;
const mockGetJobExternalPacReport = getJobExternalPacReport as unknown as ReturnType<typeof vi.fn>;
const mockUploadJobExternalPacReportFile = uploadJobExternalPacReportFile as unknown as ReturnType<typeof vi.fn>;
const mockConfirmJobExternalPacReportUpload = confirmJobExternalPacReportUpload as unknown as ReturnType<typeof vi.fn>;
const mockDeleteJobExternalPacReport = deleteJobExternalPacReport as unknown as ReturnType<typeof vi.fn>;
const mockGetJobPacWcagReport = getJobPacWcagReport as unknown as ReturnType<typeof vi.fn>;
const mockUploadJobPacWcagReportFile = uploadJobPacWcagReportFile as unknown as ReturnType<typeof vi.fn>;
const mockConfirmJobPacWcagReportUpload = confirmJobPacWcagReportUpload as unknown as ReturnType<typeof vi.fn>;
const mockDeleteJobPacWcagReport = deleteJobPacWcagReport as unknown as ReturnType<typeof vi.fn>;

/** An axios-shaped rejection carrying the backend's own error message. */
function apiError(message: string) {
  return Object.assign(new Error('Request failed with status code 400'), {
    isAxiosError: true,
    response: { status: 400, data: { success: false, error: { code: 'PAC_REPORT_WRONG_STANDARD', message } } },
  });
}

function buildWcagReport(overrides?: Partial<JobExternalPacWcagReport>): JobExternalPacWcagReport {
  return {
    id: 'wcag-1',
    jobId: 'job-1',
    originalFileName: 'synthetic-wcag.pdf',
    mimeType: 'application/pdf',
    size: 1024,
    guidelines: [
      { id: '1.1', passed: 5, warned: 0, failed: 0 },
      { id: '1.4', passed: 9, warned: 0, failed: 7 },
    ],
    pass: 14,
    warned: 0,
    fail: 7,
    countsStatus: 'parsed',
    countsError: null,
    reportStandard: 'WCAG 2.2',
    createdAt: '2026-10-28T10:00:00Z',
    downloadUrl: 'https://s3.example.com/wcag-download-url',
    ...overrides,
  };
}

function buildExternalReport(overrides?: Partial<JobExternalPacReport>): JobExternalPacReport {
  return {
    id: 'ext-report-1',
    jobId: 'job-1',
    s3Key: 'job-storage/job-1/external-pac-report/report.pdf',
    originalFileName: 'report.pdf',
    mimeType: 'application/pdf',
    size: 1024,
    pass: 40,
    fail: 2,
    untested: 5,
    humanRequired: 1,
    notApplicable: 0,
    categories: buildCategories({ fonts: { passed: 8, warned: 1, failed: 2 } }),
    countsStatus: 'parsed',
    countsError: null,
    reportStandard: 'PDF/UA-1',
    uploadedById: 'user-1',
    createdAt: '2026-10-28T10:00:00Z',
    downloadUrl: 'https://s3.example.com/download-url',
    ...overrides,
  };
}

function buildReport(source?: 'ninja' | 'verapdf' | 'pdfa11y'): PacReport {
  return {
    jobId: 'job-1',
    fileName: 'report.pdf',
    generatedAt: '2024-01-15T10:00:00Z',
    ninjaVersion: '1.0.0',
    isTagged: true,
    summary: { total: 1, pass: 0, fail: 1, untested: 0, humanRequired: 0, notApplicable: 0 },
    checkpoints: [
      {
        id: '01',
        title: 'Real Content',
        status: 'FAIL',
        conditions: [
          {
            id: '01-001',
            description: 'Content shall be marked as either Real or Artifact.',
            how: 'M',
            status: 'FAIL',
            issueIds: ['issue-1'],
            source,
          },
        ],
      },
    ],
  };
}

function buildQuota(overrides?: Partial<Axes4QuotaStatus>): Axes4QuotaStatus {
  return {
    configured: true,
    pagesUsedThisPeriod: 10,
    pagesLimitThisPeriod: 100,
    periodResetAt: '2026-11-01T12:00:00Z',
    ...overrides,
  };
}

function buildLiveResult(overrides?: Partial<Axes4LiveResult>): Axes4LiveResult {
  return {
    ran: true,
    uaIndex: 48.73,
    configured: true,
    source: 'original',
    failures: [
      { checkId: 'FontsAreEmbedded', description: 'Font not embedded', pageNumber: 1, count: 1 },
      { checkId: 'ValidLanguageCheck', description: 'Document language metadata contains a syntax error', count: 1 },
    ],
    ...overrides,
  };
}

describe('PacReportModal', () => {
  beforeEach(() => {
    mockGetPacReport.mockReset();
    mockRunLivePacCheck.mockReset();
    mockGetAxes4QuotaStatus.mockReset().mockResolvedValue(buildQuota({ configured: false }));
    mockGetJobExternalPacReport.mockReset().mockResolvedValue(null);
    mockUploadJobExternalPacReportFile.mockReset();
    mockConfirmJobExternalPacReportUpload.mockReset();
    mockDeleteJobExternalPacReport.mockReset();
    mockGetJobPacWcagReport.mockReset().mockResolvedValue(null);
    mockUploadJobPacWcagReportFile.mockReset();
    mockConfirmJobPacWcagReportUpload.mockReset();
    mockDeleteJobPacWcagReport.mockReset();
  });

  it('shows a provenance badge on a failing condition when the backend attributes a source', async () => {
    mockGetPacReport.mockResolvedValue(buildReport('verapdf'));

    render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

    await waitFor(() => expect(screen.getByText('veraPDF')).toBeInTheDocument());
  });

  it('renders the newer pdfa11y source correctly', async () => {
    mockGetPacReport.mockResolvedValue(buildReport('pdfa11y'));

    render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

    await waitFor(() => expect(screen.getByText('pdfa11y')).toBeInTheDocument());
  });

  it('does not show a provenance badge when the condition has no source (older reports)', async () => {
    mockGetPacReport.mockResolvedValue(buildReport(undefined));

    render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

    await waitFor(() => expect(screen.getByText('01-001')).toBeInTheDocument());
    expect(screen.queryByText('Ninja')).not.toBeInTheDocument();
    expect(screen.queryByText('veraPDF')).not.toBeInTheDocument();
    expect(screen.queryByText('pdfa11y')).not.toBeInTheDocument();
  });

  describe('axes4 Live Check tab', () => {
    it('hides the tab entirely when axes4 is not configured in this environment', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      let resolveQuota!: (q: Axes4QuotaStatus) => void;
      mockGetAxes4QuotaStatus.mockImplementation(() => new Promise((resolve) => { resolveQuota = resolve; }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      await waitFor(() => expect(mockGetAxes4QuotaStatus).toHaveBeenCalled());
      // Resolve inside act and wait for the response to actually be applied
      // (not just confirm the mock was called) before asserting the tab
      // stays absent — otherwise this could pass even if the tab briefly
      // appeared and nothing ever re-hid it.
      await act(async () => { resolveQuota(buildQuota({ configured: false })); });

      expect(screen.queryByRole('tab', { name: 'axes4 Live Check' })).not.toBeInTheDocument();
    });

    it('shows the tab and the quota line when configured', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota({ pagesUsedThisPeriod: 42, pagesLimitThisPeriod: 500 }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));

      expect(await screen.findByText(/42 of 500 pages used this period/)).toBeInTheDocument();
      expect(screen.getByText(/resets Nov 1, 2026/)).toBeInTheDocument();
    });

    it('disables Run Live Check once the page quota is exhausted', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota({ pagesUsedThisPeriod: 100, pagesLimitThisPeriod: 100 }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));

      const runButton = await screen.findByRole('button', { name: 'Run Live Check' });
      expect(runButton).toBeDisabled();
      expect(runButton).toHaveAttribute('title', expect.stringMatching(/quota exhausted/i));
    });

    it('shows distinct loading copy while the live check is running, not the free report\'s "Generating report…"', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      let resolveRun!: (v: Axes4LiveResult) => void;
      mockRunLivePacCheck.mockImplementation(() => new Promise((resolve) => { resolveRun = resolve; }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));

      expect(await screen.findByText(/Running live axes4 PAC Cloud check — this can take a minute or two…/)).toBeInTheDocument();
      expect(screen.queryByText('Generating report…')).not.toBeInTheDocument();

      resolveRun(buildLiveResult({ ran: false }));
      await screen.findByText(/This check could not complete/);
    });

    it('renders the uaIndex and the flat failure list on a successful run, including a document-level failure with no pageNumber', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult());

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));

      expect(await screen.findByText('48.7')).toBeInTheDocument();
      expect(screen.getByText('FontsAreEmbedded')).toBeInTheDocument();
      expect(screen.getByText('Page 1')).toBeInTheDocument();
      expect(screen.getByText('ValidLanguageCheck')).toBeInTheDocument();
      expect(screen.getByText('Document-level')).toBeInTheDocument();
    });

    it('shows the failure count multiplier only when greater than 1', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult({
        failures: [{ checkId: 'RepeatedCheck', description: 'Happens a lot', count: 3 }],
      }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));

      expect(await screen.findByText('×3')).toBeInTheDocument();
    });

    it('shows a neutral (non-error-styled) message when ran is false, since it is an expected outcome not a failure', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult({ ran: false, uaIndex: undefined, failures: [] }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));

      const message = await screen.findByText(/This check could not complete/);
      expect(message).toBeInTheDocument();
      expect(message.className).not.toMatch(/text-red/);
    });

    it('shows a rate-limit-specific message on a 429, not a generic error', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      mockRunLivePacCheck.mockRejectedValue({
        isAxiosError: true,
        message: 'Request failed with status code 429',
        response: { status: 429, data: {} },
      });

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));

      expect(await screen.findByText(/axes4 live check rate limit reached — try again in about a minute/)).toBeInTheDocument();
    });

    it('refetches quota after a successful run so the used/limit line updates without reopening the modal', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus
        .mockResolvedValueOnce(buildQuota({ pagesUsedThisPeriod: 10, pagesLimitThisPeriod: 100 }))
        .mockResolvedValueOnce(buildQuota({ pagesUsedThisPeriod: 15, pagesLimitThisPeriod: 100 }));
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult());

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      expect(await screen.findByText(/10 of 100 pages used this period/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Run Live Check' }));

      expect(await screen.findByText(/15 of 100 pages used this period/)).toBeInTheDocument();
      expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(2);
    });

    it('does not refetch quota after a run that did not complete (ran: false) — nothing was billed', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult({ ran: false, uaIndex: undefined, failures: [] }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      await waitFor(() => expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole('button', { name: 'Run Live Check' }));
      await screen.findByText(/This check could not complete/);

      expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(1);
    });

    it('regression (CodeRabbit): preserves the in-flight run and its eventual result across a tab switch, and does not let a second run start while the first is still pending', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValue(buildQuota());
      let resolveRun!: (v: Axes4LiveResult) => void;
      mockRunLivePacCheck.mockImplementation(() => new Promise((resolve) => { resolveRun = resolve; }));

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Run Live Check' }));
      await screen.findByText(/Running live axes4 PAC Cloud check/);

      // Switch away (unmounts Axes4LiveCheckPanel via TabsContent) and back.
      fireEvent.click(screen.getByRole('tab', { name: 'Ninja Report' }));
      fireEvent.click(screen.getByRole('tab', { name: 'axes4 Live Check' }));

      // Still shows the in-flight state, not a freshly-reset enabled button —
      // and clicking it again (as an operator returning to check might) must
      // not fire a second, separately-billed request.
      const runButtonAfterReturn = screen.getByRole('button', { name: /Running live axes4 PAC Cloud check/ });
      expect(runButtonAfterReturn).toBeDisabled();
      fireEvent.click(runButtonAfterReturn);
      expect(mockRunLivePacCheck).toHaveBeenCalledTimes(1);

      await act(async () => { resolveRun(buildLiveResult()); });

      expect(await screen.findByText('48.7')).toBeInTheDocument();
    });

    it('regression (CodeRabbit): clears a stale quota from a previous open when the new fetch fails, instead of leaving old configured/usage state visible', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetAxes4QuotaStatus.mockResolvedValueOnce(buildQuota());

      const { rerender } = render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);
      expect(await screen.findByRole('tab', { name: 'axes4 Live Check' })).toBeInTheDocument();

      // Close, then reopen with a failing quota fetch this time.
      rerender(<PacReportModal isOpen={false} jobId="job-1" onClose={() => {}} />);
      mockGetAxes4QuotaStatus.mockRejectedValueOnce(new Error('network error'));
      rerender(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      await waitFor(() => expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(2));
      // The stale "configured" tab from the first open must not keep showing
      // just because this reopen's own fetch failed.
      await waitFor(() => expect(screen.queryByRole('tab', { name: 'axes4 Live Check' })).not.toBeInTheDocument());
    });

    it('regression (CodeRabbit): applies only the most recently started quota response when two post-run refreshes resolve out of order', async () => {
      mockGetPacReport.mockResolvedValue(buildReport());
      let resolveFirstRunQuota!: (q: Axes4QuotaStatus) => void;
      let resolveSecondRunQuota!: (q: Axes4QuotaStatus) => void;
      mockGetAxes4QuotaStatus
        .mockResolvedValueOnce(buildQuota({ pagesUsedThisPeriod: 10 })) // initial open fetch
        .mockImplementationOnce(() => new Promise((resolve) => { resolveFirstRunQuota = resolve; })) // after 1st run
        .mockImplementationOnce(() => new Promise((resolve) => { resolveSecondRunQuota = resolve; })); // after 2nd run
      mockRunLivePacCheck.mockResolvedValue(buildLiveResult());

      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} />);

      fireEvent.click(await screen.findByRole('tab', { name: 'axes4 Live Check' }));
      expect(await screen.findByText(/10 of 100 pages used this period/)).toBeInTheDocument();

      // First run — its own result resolves fast (re-enabling the button),
      // but the quota refresh it triggers is left pending.
      fireEvent.click(screen.getByRole('button', { name: 'Run Live Check' }));
      await screen.findByText('48.7');
      await waitFor(() => expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(2));

      // Operator runs it again before the first refresh ever resolved.
      fireEvent.click(screen.getByRole('button', { name: 'Run Live Check' }));
      await waitFor(() => expect(mockGetAxes4QuotaStatus).toHaveBeenCalledTimes(3));

      // The second (newer) refresh resolves first with fresh data...
      await act(async () => { resolveSecondRunQuota(buildQuota({ pagesUsedThisPeriod: 30 })); });
      expect(await screen.findByText(/30 of 100 pages used this period/)).toBeInTheDocument();

      // ...and the first (now-stale) refresh arriving late must not
      // overwrite it.
      await act(async () => { resolveFirstRunQuota(buildQuota({ pagesUsedThisPeriod: 20 })); });
      expect(screen.getByText(/30 of 100 pages used this period/)).toBeInTheDocument();
      expect(screen.queryByText(/20 of 100 pages used this period/)).not.toBeInTheDocument();
    });
  });

  describe('External PAC Report tab', () => {
    const PDFUA_FILE = 'PAC PDF/UA report (PDF)';
    const PDFUA_UPLOAD = 'Upload PAC PDF/UA report';
    const WCAG_FILE = 'PAC WCAG report (PDF)';
    const WCAG_UPLOAD = 'Upload PAC WCAG report';
    const open = async (isOwner = true) => {
      render(<PacReportModal isOpen jobId="job-1" onClose={() => {}} isOwner={isOwner} />);
      fireEvent.click(await screen.findByRole('tab', { name: 'External PAC Report' }));
    };

    beforeEach(() => {
      mockGetPacReport.mockResolvedValue(buildReport());
      mockGetJobPacWcagReport.mockReset();
      mockGetJobPacWcagReport.mockResolvedValue(null);
      mockUploadJobExternalPacReportFile.mockReset();
      mockConfirmJobExternalPacReportUpload.mockReset();
      mockUploadJobPacWcagReportFile.mockReset();
      mockConfirmJobPacWcagReportUpload.mockReset();
    });

    it('shows both upload forms to the owner, with no count fields: counts are read from the file', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      await open();

      expect(await screen.findByLabelText(PDFUA_FILE)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: PDFUA_UPLOAD })).toBeInTheDocument();
      expect(screen.getByLabelText(WCAG_FILE)).toBeInTheDocument();
      expect(screen.queryByLabelText('PDF Syntax failed')).not.toBeInTheDocument();
    });

    it('shows view-only messages (no upload forms) to a non-owner when nothing has been uploaded', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      await open(false);

      expect(await screen.findByText('No PAC PDF/UA report has been uploaded for this job.')).toBeInTheDocument();
      expect(screen.getByText('No PAC WCAG report has been uploaded for this job.')).toBeInTheDocument();
      expect(screen.queryByLabelText(PDFUA_FILE)).not.toBeInTheDocument();
    });

    it('uploads the file, then confirms that exact upload (uploadId) without sending any counts', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      mockUploadJobExternalPacReportFile.mockResolvedValue({ uploadId: '6f1c2b0e-3d4a-4b5c-8d9e-0f1a2b3c4d5e' });
      mockConfirmJobExternalPacReportUpload.mockResolvedValue(buildExternalReport());
      await open();

      const file = new File(['pac-bytes'], 'report.pdf', { type: 'application/pdf' });
      fireEvent.change(await screen.findByLabelText(PDFUA_FILE), { target: { files: [file] } });
      fireEvent.click(screen.getByRole('button', { name: PDFUA_UPLOAD }));

      await waitFor(() => expect(mockUploadJobExternalPacReportFile).toHaveBeenCalledWith('job-1', file));
      expect(mockConfirmJobExternalPacReportUpload).toHaveBeenCalledWith('job-1', {
        uploadId: '6f1c2b0e-3d4a-4b5c-8d9e-0f1a2b3c4d5e',
        originalFileName: 'report.pdf',
        mimeType: 'application/pdf',
      });
      expect(await screen.findByText('report.pdf')).toBeInTheDocument();
      expect(screen.getByText('Fonts')).toBeInTheDocument();
    });

    it('against a backend that issues no uploadId, confirms without one (no undefined key sent)', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      mockUploadJobExternalPacReportFile.mockResolvedValue({});
      mockConfirmJobExternalPacReportUpload.mockResolvedValue(buildExternalReport());
      await open();

      fireEvent.change(await screen.findByLabelText(PDFUA_FILE), { target: { files: [new File(['x'], 'report.pdf', { type: 'application/pdf' })] } });
      fireEvent.click(screen.getByRole('button', { name: PDFUA_UPLOAD }));

      await waitFor(() => expect(mockConfirmJobExternalPacReportUpload).toHaveBeenCalled());
      expect(mockConfirmJobExternalPacReportUpload.mock.calls[0][1]).not.toHaveProperty('uploadId');
      expect(mockConfirmJobExternalPacReportUpload.mock.calls[0][1]).not.toHaveProperty('summary');
    });

    it('asks for a file before uploading', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      await open();
      fireEvent.click(await screen.findByRole('button', { name: PDFUA_UPLOAD }));
      expect(await screen.findByText('Choose the PAC PDF/UA report file first.')).toBeInTheDocument();
      expect(mockUploadJobExternalPacReportFile).not.toHaveBeenCalled();
    });

    it("shows the backend's message when the WCAG report is put in the PDF/UA slot", async () => {
      mockGetJobExternalPacReport.mockResolvedValue(null);
      mockUploadJobExternalPacReportFile.mockResolvedValue({ uploadId: '6f1c2b0e-3d4a-4b5c-8d9e-0f1a2b3c4d5e' });
      mockConfirmJobExternalPacReportUpload.mockRejectedValue(apiError("This is PAC's WCAG report. Upload PAC's PDF/UA report here."));
      await open();

      fireEvent.change(await screen.findByLabelText(PDFUA_FILE), { target: { files: [new File(['x'], 'r.pdf', { type: 'application/pdf' })] } });
      fireEvent.click(screen.getByRole('button', { name: PDFUA_UPLOAD }));

      expect(await screen.findByText("This is PAC's WCAG report. Upload PAC's PDF/UA report here.")).toBeInTheDocument();
    });

    it('renders the 11-category breakdown for counts read from the file', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(buildExternalReport());
      await open();

      expect(await screen.findByText('Fonts')).toBeInTheDocument();
      expect(screen.getByText('Role Mapping')).toBeInTheDocument();
      expect(screen.queryByText(/Couldn't read counts/)).not.toBeInTheDocument();
    });

    it("says it couldn't read the counts, and shows no zeros, when the report was unreadable", async () => {
      mockGetJobExternalPacReport.mockResolvedValue(
        buildExternalReport({ countsStatus: 'unreadable', countsError: 'no-counts-table', categories: null, pass: null, fail: null }),
      );
      await open();

      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read counts from this report. No PASSED / WARNED / FAILED table was found.");
      expect(screen.queryByText('Fonts')).not.toBeInTheDocument();
      expect(screen.queryByText('Total')).not.toBeInTheDocument();
    });

    it('never shows the zeros of a report uploaded before counts were read from the file', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(
        buildExternalReport({ countsStatus: undefined, countsError: undefined, categories: buildCategories(), fail: 0, pass: 0 }),
      );
      await open();

      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read counts: this report was uploaded before counts were read from the file. A certification already issued on it stays valid");
      expect(screen.queryByText('Fonts')).not.toBeInTheDocument();
    });

    it('shows Remove for the owner, removes the report, and reverts to the upload form', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(buildExternalReport());
      mockDeleteJobExternalPacReport.mockResolvedValue(undefined);
      await open();

      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

      await waitFor(() => expect(mockDeleteJobExternalPacReport).toHaveBeenCalledWith('job-1'));
      expect(await screen.findByLabelText(PDFUA_FILE)).toBeInTheDocument();
    });

    it('hides Remove for a non-owner viewing an existing report, but still shows Download', async () => {
      mockGetJobExternalPacReport.mockResolvedValue(buildExternalReport());
      await open(false);

      expect(await screen.findByText('Download')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    });

    it('refetches before navigating on Download, since the baked-in presigned URL can go stale', async () => {
      mockGetJobExternalPacReport
        .mockResolvedValueOnce(buildExternalReport({ downloadUrl: 'https://s3.example.com/stale' }))
        .mockResolvedValueOnce(buildExternalReport({ downloadUrl: 'https://s3.example.com/fresh' }));
      await open();
      await screen.findByText('Download');

      fireEvent.click(screen.getByText('Download'));

      await waitFor(() => expect(mockGetJobExternalPacReport).toHaveBeenCalledTimes(2));
    });

    describe('WCAG report', () => {
      beforeEach(() => {
        mockGetJobExternalPacReport.mockResolvedValue(null);
      });

      it('shows its guideline rows and names the failed guidelines', async () => {
        mockGetJobPacWcagReport.mockResolvedValue(buildWcagReport());
        await open();

        expect(await screen.findByText('Failed in 1 guideline: 1.4 (7)')).toBeInTheDocument();
        expect(screen.getByText('synthetic-wcag.pdf')).toBeInTheDocument();
      });

      it('uploads and confirms the WCAG report in its own slot', async () => {
        mockUploadJobPacWcagReportFile.mockResolvedValue({ uploadId: '7a2d3c1f-4e5b-4c6d-9e0f-1a2b3c4d5e6f' });
        mockConfirmJobPacWcagReportUpload.mockResolvedValue(buildWcagReport());
        await open();

        const file = new File(['x'], 'wcag.pdf', { type: 'application/pdf' });
        fireEvent.change(await screen.findByLabelText(WCAG_FILE), { target: { files: [file] } });
        fireEvent.click(screen.getByRole('button', { name: WCAG_UPLOAD }));

        await waitFor(() => expect(mockConfirmJobPacWcagReportUpload).toHaveBeenCalledWith('job-1', {
          uploadId: '7a2d3c1f-4e5b-4c6d-9e0f-1a2b3c4d5e6f', originalFileName: 'wcag.pdf', mimeType: 'application/pdf',
        }));
        expect(mockUploadJobExternalPacReportFile).not.toHaveBeenCalled();
        expect(await screen.findByText('Failed in 1 guideline: 1.4 (7)')).toBeInTheDocument();
      });

      it("shows the backend's message when the PDF/UA report is put in the WCAG slot", async () => {
        mockUploadJobPacWcagReportFile.mockResolvedValue({ uploadId: '7a2d3c1f-4e5b-4c6d-9e0f-1a2b3c4d5e6f' });
        mockConfirmJobPacWcagReportUpload.mockRejectedValue(apiError("This is PAC's PDF/UA report. Upload it as the PDF/UA report."));
        await open();

        fireEvent.change(await screen.findByLabelText(WCAG_FILE), { target: { files: [new File(['x'], 'w.pdf', { type: 'application/pdf' })] } });
        fireEvent.click(screen.getByRole('button', { name: WCAG_UPLOAD }));

        expect(await screen.findByText("This is PAC's PDF/UA report. Upload it as the PDF/UA report.")).toBeInTheDocument();
      });

      it("says it couldn't read an unreadable WCAG report's counts", async () => {
        mockGetJobPacWcagReport.mockResolvedValue(buildWcagReport({ countsStatus: 'unreadable', countsError: 'not-a-pdf', guidelines: null, pass: null, fail: null }));
        await open();

        expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read counts from this report. The file is not a PDF.");
        expect(screen.queryByText(/Failed in/)).not.toBeInTheDocument();
      });

      it('removes it without touching the PDF/UA report', async () => {
        mockGetJobPacWcagReport.mockResolvedValue(buildWcagReport());
        mockDeleteJobPacWcagReport.mockResolvedValue(undefined);
        await open();

        fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(mockDeleteJobPacWcagReport).toHaveBeenCalledWith('job-1'));
        expect(mockDeleteJobExternalPacReport).not.toHaveBeenCalled();
        expect(await screen.findByLabelText(WCAG_FILE)).toBeInTheDocument();
      });
    });
  });
});
