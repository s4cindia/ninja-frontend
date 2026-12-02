import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { ReAuditSection, REAUDIT_POLL_MS } from './ReAuditSection';
import { api } from '@/services/api';
import { uploadService } from '@/services/upload.service';

vi.mock('@/services/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }));
vi.mock('@/services/upload.service', () => ({
  uploadService: { getPresignedUrl: vi.fn(), uploadToS3: vi.fn(), confirmUpload: vi.fn() },
}));

const post = vi.mocked(api.post);
const get = vi.mocked(api.get);
const presign = vi.mocked(uploadService.getPresignedUrl);
const putToS3 = vi.mocked(uploadService.uploadToS3);
const confirm = vi.mocked(uploadService.confirmUpload);
const PRESIGNED = { uploadUrl: 'https://s3.example.test/put', fileKey: 'uploads/t/k.epub', fileId: 'file-9', expiresIn: 900 };

const DONE = {
  status: 200,
  data: {
    success: false,
    data: {
      reauditJobId: 'reaudit-1', status: 'COMPLETED',
      originalIssues: 12, fixedIssues: 9, remainingIssues: 3, remainingIssuesList: [],
      score: 84, scoreComplete: false, scoreIncompleteReason: 'Ace not run (timeout)',
    },
  },
};
const RUNNING = { status: 202, data: { success: true, data: { reauditJobId: 'reaudit-1', status: 'PROCESSING', pollUrl: '/api/v1/epub/job/job-1/reaudit/reaudit-1' } } };

function upload() {
  const input = screen.getByLabelText('EPUB file upload') as HTMLInputElement;
  const file = new File(['PK'], 'fixed.epub', { type: 'application/epub+zip' });
  fireEvent.change(input, { target: { files: [file] } });
}

describe('ReAuditSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    presign.mockResolvedValue(PRESIGNED);
    putToS3.mockResolvedValue(undefined);
    confirm.mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it('shows the result straight away when the re-audit finishes within the request, with the score-incomplete note', async () => {
    post.mockResolvedValue(DONE as never);
    const onComplete = vi.fn();
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={onComplete} />);
    upload();

    expect(await screen.findByText('Re-Audit Results')).toBeInTheDocument();
    expect(screen.getByText('84%')).toBeInTheDocument();
    expect(screen.getByTestId('score-incomplete')).toHaveTextContent('Score incomplete: Ace not run (timeout)');
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ originalIssues: 12, resolved: 9, stillPending: 3, score: 84, scoreComplete: false }));
    expect(get).not.toHaveBeenCalled();
  });

  it('on 202 shows "Re-audit running…" (never zeros), polls the GET endpoint, then shows the result', async () => {
    post.mockResolvedValue(RUNNING as never);
    get.mockResolvedValueOnce({ status: 202, data: RUNNING.data } as never).mockResolvedValueOnce(DONE as never);
    const onComplete = vi.fn();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={onComplete} />);

    upload();
    expect(await screen.findByText('Re-audit running…')).toBeInTheDocument();
    expect(screen.queryByText('Re-Audit Results')).not.toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(REAUDIT_POLL_MS); });
    expect(get).toHaveBeenCalledWith('/epub/job/job-1/reaudit/reaudit-1');
    expect(screen.getByText('Re-audit running…')).toBeInTheDocument();
    expect(screen.queryByText('Re-Audit Results')).not.toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(REAUDIT_POLL_MS); });
    await waitFor(() => expect(screen.getByText('Re-Audit Results')).toBeInTheDocument());
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Re-audit running…')).not.toBeInTheDocument();
    expect(screen.getByText('84%')).toBeInTheDocument();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ resolved: 9, stillPending: 3 }));
  });

  it('shows the backend error when the re-audit fails while polling', async () => {
    post.mockResolvedValue(RUNNING as never);
    get.mockRejectedValue({ response: { status: 500, data: { success: false, error: 'Original remediation plan not found' } } });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={vi.fn()} />);

    upload();
    expect(await screen.findByText('Re-audit running…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(REAUDIT_POLL_MS); });
    expect(await screen.findByText('Original remediation plan not found')).toBeInTheDocument();
    expect(screen.queryByText('Re-audit running…')).not.toBeInTheDocument();
    expect(screen.queryByText('Re-Audit Results')).not.toBeInTheDocument();
  });

  it('uploads the EPUB to S3 through a presigned URL (presign, PUT, confirm), then starts the re-audit with its fileId, not a multipart body', async () => {
    post.mockResolvedValue(DONE as never);
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={vi.fn()} />);
    upload();

    expect(await screen.findByText('Re-Audit Results')).toBeInTheDocument();
    expect(presign).toHaveBeenCalledWith('fixed.epub', 2, 'application/epub+zip');
    expect(putToS3).toHaveBeenCalledWith(PRESIGNED.uploadUrl, expect.any(File), undefined, 'application/epub+zip');
    expect(confirm).toHaveBeenCalledWith('file-9');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/epub/job/job-1/reaudit', { fileId: 'file-9' });
    // In that order: the re-audit starts only after the upload is confirmed.
    expect(presign.mock.invocationCallOrder[0]).toBeLessThan(putToS3.mock.invocationCallOrder[0]);
    expect(putToS3.mock.invocationCallOrder[0]).toBeLessThan(confirm.mock.invocationCallOrder[0]);
    expect(confirm.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0]);
  });

  it('falls back to the multipart upload when presigning is unavailable (S3 not configured)', async () => {
    presign.mockRejectedValue(Object.assign(new Error('presign failed'), { isAxiosError: true, response: { status: 500 } }));
    post.mockResolvedValue(DONE as never);
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={vi.fn()} />);
    upload();

    expect(await screen.findByText('Re-Audit Results')).toBeInTheDocument();
    expect(putToS3).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith('/epub/job/job-1/reaudit', expect.any(FormData), { headers: { 'Content-Type': 'multipart/form-data' } });
  });

  it('shows the error and starts no re-audit when the S3 upload fails', async () => {
    putToS3.mockRejectedValue(new Error('Upload failed with status 403'));
    render(<ReAuditSection jobId="job-1" pendingCount={12} onReauditComplete={vi.fn()} />);
    upload();

    expect(await screen.findByText('Upload failed with status 403')).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
