import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PdfRemediationPlanPage } from './PdfRemediationPlanPage';
import { pdfRemediationService } from '@/services/pdf-remediation.service';
import type { RemediationPlan } from '@/types/pdf-remediation.types';

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useParams: () => ({ jobId: 'job-1' }),
    useNavigate: () => vi.fn(),
    useSearchParams: () => [new URLSearchParams()],
  };
});

const mockRefetch = vi.fn();
vi.mock('@/hooks/usePdfRemediation', () => ({
  useRemediationPlan: vi.fn(),
  usePdfAutoRemediation: () => ({ executeAutoFix: vi.fn(), isLoading: false }),
}));
import { useRemediationPlan } from '@/hooks/usePdfRemediation';
const mockUseRemediationPlan = vi.mocked(useRemediationPlan);

vi.mock('@/services/pdf-remediation.service', () => ({
  pdfRemediationService: { executeAutoRemediation: vi.fn() },
}));
const mockExecuteAutoRemediation = vi.mocked(pdfRemediationService.executeAutoRemediation);

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));
import toast from 'react-hot-toast';

function basePlan(overrides: Partial<RemediationPlan> = {}): RemediationPlan {
  return {
    jobId: 'job-1',
    fileName: 'document.pdf',
    totalIssues: 5,
    autoFixableCount: 2,
    quickFixCount: 0,
    manualFixCount: 0,
    tasks: [],
    createdAt: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

describe('PdfRemediationPlanPage -- handleAutoFix 409 handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (toast.loading as ReturnType<typeof vi.fn>).mockReturnValue('toast-id');
    mockUseRemediationPlan.mockReturnValue({
      data: basePlan(),
      isLoading: false,
      error: null,
      refetch: mockRefetch,
    } as unknown as ReturnType<typeof useRemediationPlan>);
  });

  // Backend PR #1131: this page's own handleAutoFix (a second call site for
  // executeAutoRemediation, alongside AutoFixButton) is rejected with a 409
  // while another remediation cycle -- Auto Mode's own, or another
  // auto-fix/quick-fix -- holds the job's lock.
  it('shows the "another fix or Auto Mode" message, not the raw lock error, when "Fix Automatically" hits the 409', async () => {
    mockExecuteAutoRemediation.mockRejectedValue({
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

    render(<MemoryRouter><PdfRemediationPlanPage /></MemoryRouter>);

    // Exact name -- AutoFixButton's own button (also rendered on this page)
    // is named "Fix Automatically (2)", with the count; a regex would match both.
    fireEvent.click(screen.getByRole('button', { name: 'Fix Automatically' }));

    await waitFor(() => expect(mockExecuteAutoRemediation).toHaveBeenCalledWith('job-1'));
    expect(toast.error).toHaveBeenCalledWith(
      'Another fix or Auto Mode is running on this job; try again when it finishes',
      { id: 'toast-id' }
    );
    expect(toast.error).not.toHaveBeenCalledWith(
      expect.stringContaining('the loop cannot start yet'),
      expect.anything()
    );
  });

  it('shows the raw backend message and code for a non-lock error (existing behavior)', async () => {
    mockExecuteAutoRemediation.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed',
      response: {
        status: 500,
        data: { error: { code: 'INTERNAL_ERROR', message: 'Something broke' } },
      },
    });

    render(<MemoryRouter><PdfRemediationPlanPage /></MemoryRouter>);

    fireEvent.click(screen.getByRole('button', { name: 'Fix Automatically' }));

    await waitFor(() => expect(mockExecuteAutoRemediation).toHaveBeenCalledWith('job-1'));
    expect(toast.error).toHaveBeenCalledWith('Something broke (INTERNAL_ERROR)', { id: 'toast-id' });
  });
});
