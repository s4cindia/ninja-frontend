/**
 * Synthetic data only: neutral file names and generic Acrobat rule names,
 * never a real report (public repo).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { AcrobatReportModal } from './AcrobatReportModal';
import { acrobatReportService, type JobExternalAcrobatReport } from '@/services/acrobat-report.service';
import { certificationService } from '@/services/certification.service';

vi.mock('@/services/acrobat-report.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/acrobat-report.service')>('@/services/acrobat-report.service');
  return {
    ...actual,
    acrobatReportService: {
      getAcrobatReport: vi.fn(),
      uploadAcrobatReportFile: vi.fn(),
      confirmAcrobatReportUpload: vi.fn(),
      deleteAcrobatReport: vi.fn(),
      getAcrobatReportUploadUrl: vi.fn(),
    },
  };
});

vi.mock('@/services/certification.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/certification.service')>('@/services/certification.service');
  return { ...actual, certificationService: { getCertification: vi.fn() } };
});

const svc = vi.mocked(acrobatReportService);
const cert = vi.mocked(certificationService);
const viewerCanAct = (can: boolean) =>
  cert.getCertification.mockResolvedValue({ active: null, history: [], currentRemediatedSha256: 'a'.repeat(64), viewerCanAct: can });

function report(over: Partial<JobExternalAcrobatReport> = {}): JobExternalAcrobatReport {
  return {
    id: 'r-1', jobId: 'job-1', originalFileName: 'synthetic-report.html', size: 2048,
    passed: 28, failed: 2, needsManualCheck: 2, skipped: 0, passedManually: 0, failedManually: 0,
    countsSource: 'parsed',
    failedRules: [
      { category: 'Page Content', rule: 'Tab order', ruleId: 'TabOrder', status: 'Failed', description: 'Tab order is consistent with structure order' },
      { category: 'Tables', rule: 'Headers', ruleId: 'TableHeaders', status: 'Failed', description: 'Tables should have headers' },
    ],
    parseWarnings: [],
    remediatedSha256: 'a'.repeat(64),
    uploadedById: 'u-1', createdAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-28T00:00:00Z',
    downloadUrl: 'https://s3.example/report.html',
    ...over,
  };
}

const EMPTY_PARSE = { trusted: false, counts: null, failedRules: [], rules: [], warnings: [] };
const htmlFile = (name = 'synthetic-report.html') => new File(['<html>synthetic</html>'], name, { type: 'text/html' });

function countsRequired(parse: object) {
  return new AxiosError('Unprocessable', '422', undefined, undefined, {
    status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code: 'ACROBAT_REPORT_COUNTS_REQUIRED', message: 'Enter the counts', details: { parse } } },
  });
}

function renderModal(canAct = true) {
  viewerCanAct(canAct);
  return render(<AcrobatReportModal isOpen onClose={vi.fn()} jobId="job-1" />);
}

async function chooseAndUpload(file = htmlFile()) {
  fireEvent.change(await screen.findByLabelText('Acrobat report file (.html)'), { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Upload Acrobat report' }));
}

describe('AcrobatReportModal', () => {
  beforeEach(() => { vi.clearAllMocks(); viewerCanAct(true); });

  it('shows the counts, the counts source and every failed rule of an attached report', async () => {
    svc.getAcrobatReport.mockResolvedValue(report());
    renderModal();

    expect(await screen.findByText(/synthetic-report\.html · counts read from the report/)).toBeInTheDocument();
    expect(screen.getByText('Failed rules (2)')).toBeInTheDocument();
    expect(screen.getByText('Tab order')).toBeInTheDocument();
    expect(screen.getByText('Headers')).toBeInTheDocument();
    expect(screen.getByText('28')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns when the report predates any remediated PDF (certification refuses it)', async () => {
    svc.getAcrobatReport.mockResolvedValue(report({ remediatedSha256: null, countsSource: 'operator' }));
    renderModal();

    expect(await screen.findByText(/counts entered by the operator/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/before this job had a remediated PDF/);
  });

  it('shows the guidance (all checks, do not attach the report) and uploads + confirms a .html file', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-1' });
    svc.confirmAcrobatReportUpload.mockResolvedValue({ report: report(), parse: { ...EMPTY_PARSE, trusted: true } });
    renderModal();

    expect(await screen.findByText(/all checks selected/)).toBeInTheDocument();
    expect(screen.getByText(/Attach report to document/)).toBeInTheDocument();

    await chooseAndUpload();

    await waitFor(() => expect(svc.confirmAcrobatReportUpload).toHaveBeenCalledWith('job-1', {
      uploadId: 'up-1', originalFileName: 'synthetic-report.html',
    }));
    expect(await screen.findByText('Failed rules (2)')).toBeInTheDocument();
  });

  it('refuses a non-HTML file before uploading', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    renderModal();

    await chooseAndUpload(new File(['%PDF'], 'synthetic.pdf', { type: 'application/pdf' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Acrobat accessibility reports are .html files.');
    expect(svc.uploadAcrobatReportFile).not.toHaveBeenCalled();
  });

  it('asks for the counts when the report cannot be read, pre-filled from the parse, then confirms the same upload', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-2' });
    svc.confirmAcrobatReportUpload
      .mockRejectedValueOnce(countsRequired({
        ...EMPTY_PARSE,
        counts: { passed: 29, failed: 1, needsManualCheck: 2, skipped: 0, passedManually: 0, failedManually: 0 },
        warnings: ['Summary counts disagree with the rule table'],
      }))
      .mockResolvedValueOnce({ report: report({ countsSource: 'operator' }), parse: EMPTY_PARSE });
    renderModal();

    await chooseAndUpload();

    expect(await screen.findByText(/be read unambiguously/)).toBeInTheDocument();
    expect(screen.getByText('Summary counts disagree with the rule table')).toBeInTheDocument();
    expect(screen.getByLabelText('Passed')).toHaveValue(29);

    fireEvent.change(screen.getByLabelText('Passed'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save counts' }));

    await waitFor(() => expect(svc.confirmAcrobatReportUpload).toHaveBeenLastCalledWith('job-1', {
      uploadId: 'up-2',
      originalFileName: 'synthetic-report.html',
      operatorCounts: { passed: 30, failed: 1, needsManualCheck: 2, skipped: 0, passedManually: 0, failedManually: 0 },
    }));
    expect(svc.uploadAcrobatReportFile).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/counts entered by the operator/)).toBeInTheDocument();
  });

  it('requires the four summary counts in the operator form', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-3' });
    svc.confirmAcrobatReportUpload.mockRejectedValueOnce(countsRequired(EMPTY_PARSE));
    renderModal();

    await chooseAndUpload();
    fireEvent.click(await screen.findByRole('button', { name: 'Save counts' }));

    expect(screen.getByRole('alert')).toHaveTextContent(/Enter Passed from the report.s summary\./);
    expect(svc.confirmAcrobatReportUpload).toHaveBeenCalledTimes(1);
  });

  it('shows the server error for any other confirm failure', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-4' });
    svc.confirmAcrobatReportUpload.mockRejectedValueOnce(new Error('Uploaded file not found in S3'));
    renderModal();

    await chooseAndUpload();

    expect(await screen.findByRole('alert')).toHaveTextContent('Uploaded file not found in S3');
  });

  it('replaces and removes an attached report, and warns that either revokes a certification', async () => {
    svc.getAcrobatReport.mockResolvedValue(report());
    svc.deleteAcrobatReport.mockResolvedValue();
    renderModal();

    expect(await screen.findByText(/revokes an active certification/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(screen.getByLabelText('Acrobat report file (.html)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Remove asks inline first; Cancel backs out without deleting.
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Remove this report? This revokes the certification.')).toBeInTheDocument();
    expect(svc.deleteAcrobatReport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Remove this report\?/)).not.toBeInTheDocument();
    expect(svc.deleteAcrobatReport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const confirmBox = screen.getByRole('group', { name: 'Confirm removal' });
    fireEvent.click(within(confirmBox).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(svc.deleteAcrobatReport).toHaveBeenCalledWith('job-1'));
    expect(await screen.findByLabelText('Acrobat report file (.html)')).toBeInTheDocument();
  });

  it('warns when the report was made against an earlier remediated PDF', async () => {
    svc.getAcrobatReport.mockResolvedValue(report({ currentRemediatedSha256: 'b'.repeat(64) }));
    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Uploaded against an earlier version of the remediated PDF; upload a fresh report.',
    );
  });

  it('does not warn when the report matches the current remediated PDF', async () => {
    svc.getAcrobatReport.mockResolvedValue(report({ currentRemediatedSha256: 'a'.repeat(64) }));
    renderModal();

    await screen.findByText('Failed rules (2)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns, without blocking, when the typed counts do not total 32', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-5' });
    svc.confirmAcrobatReportUpload
      .mockRejectedValueOnce(countsRequired({
        ...EMPTY_PARSE,
        counts: { passed: 29, failed: 1, needsManualCheck: 2, skipped: 0, passedManually: 0, failedManually: 0 },
      }))
      .mockResolvedValueOnce({ report: report({ countsSource: 'operator' }), parse: EMPTY_PARSE });
    renderModal();

    await chooseAndUpload();
    await screen.findByRole('button', { name: 'Save counts' });
    expect(screen.queryByText(/full check set is 32/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Skipped'), { target: { value: '3' } });
    expect(screen.getByRole('status')).toHaveTextContent("Totals 35; Acrobat's full check set is 32. Was 'Select all' ticked?");

    fireEvent.click(screen.getByRole('button', { name: 'Save counts' }));
    await waitFor(() => expect(svc.confirmAcrobatReportUpload).toHaveBeenCalledTimes(2));
  });

  it('shows a download error instead of failing silently', async () => {
    svc.getAcrobatReport.mockResolvedValueOnce(report()).mockRejectedValueOnce(new Error('Network down'));
    renderModal();

    fireEvent.click(await screen.findByText('Download'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  });

  it('starts clean when reopened mid-way through the counts form', async () => {
    svc.getAcrobatReport.mockResolvedValue(null);
    svc.uploadAcrobatReportFile.mockResolvedValue({ uploadId: 'up-6' });
    svc.confirmAcrobatReportUpload.mockRejectedValueOnce(countsRequired(EMPTY_PARSE));
    const onClose = vi.fn();
    const { rerender } = render(<AcrobatReportModal isOpen onClose={onClose} jobId="job-1" />);

    await chooseAndUpload();
    await screen.findByRole('button', { name: 'Save counts' });

    rerender(<AcrobatReportModal isOpen={false} onClose={onClose} jobId="job-1" />);
    rerender(<AcrobatReportModal isOpen onClose={onClose} jobId="job-1" />);

    expect(await screen.findByLabelText('Acrobat report file (.html)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save counts' })).not.toBeInTheDocument();
  });

  it('is view-only when the backend says the viewer cannot act', async () => {
    svc.getAcrobatReport.mockResolvedValueOnce(report()).mockResolvedValueOnce(null);
    const { unmount } = renderModal(false);
    await screen.findByText('Failed rules (2)');
    expect(screen.queryByRole('button', { name: 'Replace' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    unmount();

    renderModal(false);
    expect(await screen.findByText('No Acrobat report has been uploaded for this job.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Acrobat report file (.html)')).not.toBeInTheDocument();
    expect(cert.getCertification).toHaveBeenCalledWith('job-1');
  });

  it('stays view-only when the viewer check fails', async () => {
    svc.getAcrobatReport.mockResolvedValue(report());
    cert.getCertification.mockRejectedValue(new Error('network'));
    render(<AcrobatReportModal isOpen onClose={vi.fn()} jobId="job-1" />);
    await screen.findByText('Failed rules (2)');
    expect(screen.queryByRole('button', { name: 'Replace' })).not.toBeInTheDocument();
  });
});
