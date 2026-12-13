import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JobDetails } from './JobDetails';
import { jobsService, type Job } from '@/services/jobs.service';

vi.mock('@/services/jobs.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/jobs.service')>('@/services/jobs.service');
  return {
    ...actual,
    jobsService: { getJob: vi.fn(), cancelJob: vi.fn() },
  };
});

const mockGetJob = vi.mocked(jobsService.getJob);

const SAMPLE_JOB_ID = 'sample-detail-job-aaaa-bbbb-111122223333';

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
      <MemoryRouter initialEntries={[`/jobs/${SAMPLE_JOB_ID}`]}>
        <Routes>
          <Route path="/jobs/:jobId" element={<JobDetails />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('JobDetails page — Job ID header', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: writeTextMock } });
    mockGetJob.mockReset().mockResolvedValue(mockJob());
  });

  it('shows the full job id in the header', async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId('job-id')).toHaveTextContent(SAMPLE_JOB_ID);
    });
  });

  it('copies the full job id when the header copy button is clicked', async () => {
    renderPage();
    await waitFor(() => screen.getByTestId('job-id'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy job ID' }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(SAMPLE_JOB_ID));
  });
});
