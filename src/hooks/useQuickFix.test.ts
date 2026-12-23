import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { useQuickFix } from './useQuickFix';
import { pdfRemediationService } from '../services/pdf-remediation.service';

vi.mock('../services/pdf-remediation.service', () => ({
  pdfRemediationService: {
    previewFix: vi.fn(),
    applyQuickFix: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));
import toast from 'react-hot-toast';

const mockService = vi.mocked(pdfRemediationService);

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

describe('useQuickFix', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a success toast after applying a quick fix', async () => {
    mockService.applyQuickFix.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useQuickFix(), { wrapper: createWrapper() });

    await act(async () => {
      await result.current.applyQuickFix('job-1', 'issue-1', 'language', 'en');
    });

    expect(toast.success).toHaveBeenCalledWith('Quick fix applied successfully');
  });

  // Backend PR #1131: applyQuickFix is rejected with a 409 while another
  // remediation cycle -- Auto Mode's own, or another auto-fix/quick-fix --
  // holds the job's lock.
  it('shows the "another fix or Auto Mode" message, not a generic failure, when applyQuickFix hits the 409 lock-held error', async () => {
    mockService.applyQuickFix.mockRejectedValue({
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
    const { result } = renderHook(() => useQuickFix(), { wrapper: createWrapper() });

    await act(async () => {
      await expect(result.current.applyQuickFix('job-1', 'issue-1', 'language', 'en')).rejects.toBeTruthy();
    });

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Another fix or Auto Mode is running on this job; try again when it finishes');
    });
    expect(toast.error).not.toHaveBeenCalledWith('Failed to apply quick fix');
  });

  it('shows a generic failure toast for a non-lock error', async () => {
    mockService.applyQuickFix.mockRejectedValue(new Error('Network Error'));
    const { result } = renderHook(() => useQuickFix(), { wrapper: createWrapper() });

    await act(async () => {
      await expect(result.current.applyQuickFix('job-1', 'issue-1', 'language', 'en')).rejects.toBeTruthy();
    });

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to apply quick fix');
    });
  });
});
