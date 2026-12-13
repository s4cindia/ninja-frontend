import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CopyJobIdButton } from '../CopyJobIdButton';

const SAMPLE_JOB_ID = 'test-job-aaaa-bbbb-cccc-111122223333';

describe('CopyJobIdButton', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: writeTextMock } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has an accessible "Copy job ID" label', () => {
    render(<CopyJobIdButton jobId={SAMPLE_JOB_ID} />);
    expect(screen.getByRole('button', { name: 'Copy job ID' })).toBeInTheDocument();
  });

  it('copies the job id to the clipboard when clicked', async () => {
    render(<CopyJobIdButton jobId={SAMPLE_JOB_ID} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy job ID' }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(SAMPLE_JOB_ID));
  });

  it('politely announces "Copied" after a successful copy', async () => {
    render(<CopyJobIdButton jobId={SAMPLE_JOB_ID} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('');
    fireEvent.click(screen.getByRole('button', { name: 'Copy job ID' }));
    await waitFor(() => expect(status).toHaveTextContent('Copied'));
  });

  it('does not announce "Copied" when the clipboard write fails', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('denied'));
    render(<CopyJobIdButton jobId={SAMPLE_JOB_ID} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy job ID' }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalled());
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('uses a row-specific accessible label when given one, e.g. to disambiguate rows in a list', async () => {
    render(<CopyJobIdButton jobId={SAMPLE_JOB_ID} label="Copy job ID test-job" />);
    expect(screen.queryByRole('button', { name: 'Copy job ID' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy job ID test-job' }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(SAMPLE_JOB_ID));
  });
});
