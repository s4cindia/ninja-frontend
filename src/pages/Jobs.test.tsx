import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Jobs } from './Jobs';
import { jobsService, type Job } from '@/services/jobs.service';

vi.mock('@/services/jobs.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/jobs.service')>('@/services/jobs.service');
  return {
    ...actual,
    jobsService: { getJobs: vi.fn(), getJobStats: vi.fn(), cancelJob: vi.fn(), deleteJob: vi.fn() },
  };
});

const mockGetJobs = vi.mocked(jobsService.getJobs);
const mockGetJobStats = vi.mocked(jobsService.getJobStats);

const SAMPLE_JOB_ID = 'sample-job-aaaa-bbbb-cccc-111122223333';

function mockJob(overrides?: Partial<Job>): Job {
  return {
    id: SAMPLE_JOB_ID,
    type: 'EPUB_ACCESSIBILITY',
    status: 'COMPLETED',
    progress: 100,
    input: { fileName: 'sample-upload.epub' },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/jobs']}>
        <Jobs />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Jobs page — Job ID column', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: writeTextMock } });
    mockGetJobs.mockReset().mockResolvedValue({
      jobs: [mockJob()],
      pagination: { page: 1, limit: 10, total: 1, pages: 1 },
    });
    mockGetJobStats.mockReset().mockResolvedValue({ total: 1, byStatus: {}, byType: {} });
  });

  it('shows the first 8 characters of the job id in the table', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId('job-id')).toHaveTextContent(SAMPLE_JOB_ID.slice(0, 8));
    });
  });

  it('exposes the full job id via title and screen-reader-only text, with the truncated text hidden from assistive tech', async () => {
    renderPage();
    await waitFor(() => screen.getByTestId('job-id'));
    const idCell = screen.getByTestId('job-id');
    const idSpan = idCell.querySelector('span[title]');
    expect(idSpan).toHaveAttribute('title', SAMPLE_JOB_ID);
    expect(idSpan).toHaveAttribute('aria-hidden', 'true');
    expect(idCell).toHaveTextContent(`Job ID ${SAMPLE_JOB_ID}`);
  });

  it('copies the full job id when the copy button is clicked, with a row-specific accessible label', async () => {
    renderPage();
    await waitFor(() => screen.getByTestId('job-id'));
    fireEvent.click(screen.getByRole('button', { name: `Copy job ID ${SAMPLE_JOB_ID.slice(0, 8)}` }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(SAMPLE_JOB_ID));
  });
});
