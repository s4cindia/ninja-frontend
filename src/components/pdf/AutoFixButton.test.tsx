import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AutoFixButton } from './AutoFixButton';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));
import toast from 'react-hot-toast';

const mockExecuteAutoFix = vi.fn();
vi.mock('../../hooks/usePdfRemediation', () => ({
  usePdfAutoRemediation: () => ({ executeAutoFix: mockExecuteAutoFix, isLoading: false }),
}));

describe('AutoFixButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (toast.loading as ReturnType<typeof vi.fn>).mockReturnValue('toast-id');
  });

  it('shows a success toast (replacing the loading toast) and calls onSuccess when auto-fix completes', async () => {
    mockExecuteAutoFix.mockResolvedValue({ success: true, completedTasks: 3, totalTasks: 5 });
    const onSuccess = vi.fn();
    render(<AutoFixButton jobId="job-1" autoFixableCount={5} onSuccess={onSuccess} />);

    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith('Successfully fixed 3 of 5 issues', { id: 'toast-id' });
  });

  // Backend PR #1131: executeAutoRemediation is rejected with a 409 while
  // another remediation cycle -- Auto Mode's own, or another auto-fix/
  // quick-fix -- holds the job's lock.
  it('shows the "another fix or Auto Mode" message, updating the same loading toast, when the backend 409s with the lock held', async () => {
    mockExecuteAutoFix.mockRejectedValue({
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
    render(<AutoFixButton jobId="job-1" autoFixableCount={5} />);

    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(mockExecuteAutoFix).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith(
      'Another fix or Auto Mode is running on this job; try again when it finishes',
      { id: 'toast-id' }
    );
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('the loop cannot start yet'), expect.anything());
  });

  it('shows a generic failure message, updating the same loading toast, for a non-lock error', async () => {
    mockExecuteAutoFix.mockRejectedValue(new Error('Network Error'));
    render(<AutoFixButton jobId="job-1" autoFixableCount={5} />);

    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(mockExecuteAutoFix).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledWith('Failed to run auto-fix', { id: 'toast-id' });
  });

  it('disables the button when there are no auto-fixable issues', () => {
    render(<AutoFixButton jobId="job-1" autoFixableCount={0} />);
    expect(screen.getByRole('button')).toBeDisabled();
  });
});
