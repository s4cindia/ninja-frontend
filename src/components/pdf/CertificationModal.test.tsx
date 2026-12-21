/**
 * Synthetic data only: neutral file names, generic Acrobat rule names and
 * PAC check names, never a real report (public repo).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { CertificationModal } from './CertificationModal';
import { certificationService, type CertificationState, type JobCertification } from '@/services/certification.service';
import { acrobatReportService, type JobExternalAcrobatReport } from '@/services/acrobat-report.service';
import { getJobExternalPacReport, type JobExternalPacReport } from '@/services/pac-report.service';

vi.mock('@/services/certification.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/certification.service')>('@/services/certification.service');
  return {
    ...actual,
    certificationService: { getCertification: vi.fn(), certifyJob: vi.fn(), revokeCertification: vi.fn() },
  };
});
vi.mock('@/services/acrobat-report.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/acrobat-report.service')>('@/services/acrobat-report.service');
  return { ...actual, acrobatReportService: { getAcrobatReport: vi.fn() } };
});
vi.mock('@/services/pac-report.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/pac-report.service')>('@/services/pac-report.service');
  return { ...actual, getJobExternalPacReport: vi.fn() };
});

const cert = vi.mocked(certificationService);
const acrobatSvc = vi.mocked(acrobatReportService);
const getPac = vi.mocked(getJobExternalPacReport);

const SHA = 'a'.repeat(64);

function state(over: Partial<CertificationState> = {}): CertificationState {
  return { active: null, history: [], currentRemediatedSha256: SHA, viewerCanAct: true, ...over };
}

function acrobat(over: Partial<JobExternalAcrobatReport> = {}): JobExternalAcrobatReport {
  return {
    id: 'r-1', jobId: 'job-1', originalFileName: 'synthetic-report.html', size: 1,
    passed: 31, failed: 1, needsManualCheck: 2, skipped: 0, passedManually: 0, failedManually: 0,
    countsSource: 'parsed',
    failedRules: [{ category: 'Page Content', rule: 'Tab order', ruleId: 'TabOrder', status: 'Failed', description: 'Tab order' }],
    parseWarnings: [], remediatedSha256: SHA, uploadedById: 'u-1',
    createdAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-28T00:00:00Z', downloadUrl: 'https://s3.example/a.html',
    ...over,
  };
}

function pac(over: Partial<JobExternalPacReport> = {}): JobExternalPacReport {
  return {
    id: 'p-1', jobId: 'job-1', s3Key: 'k', originalFileName: 'synthetic-pac.pdf', mimeType: 'application/pdf', size: 1,
    pass: 100, fail: 3, untested: 0, humanRequired: 0, notApplicable: 0, remediatedSha256: SHA, countsStatus: 'parsed',
    uploadedById: 'u-1', createdAt: '2026-11-28T00:00:00Z', downloadUrl: 'https://s3.example/p.pdf',
    ...over,
  };
}

function certification(over: Partial<JobCertification> = {}): JobCertification {
  return {
    id: 'c-1', jobId: 'job-1', pdfSha256: SHA, remediatedFileRef: 'ref', certifiedById: 'u-1',
    certifiedAt: '2026-11-28T10:00:00Z',
    allAcrobatChecksRun: true, altTextReviewedEveryFigure: true, readingOrderSpotChecked: true, bookmarksAndTitleChecked: true,
    acrobatNotes: null, acrobatReportId: 'r-1', acrobatFailed: 1,
    acrobatWaivers: [{ ruleKey: 'TabOrder', ruleId: 'TabOrder', category: 'Page Content', rule: 'Tab order', reason: 'Known false positive', waivedById: 'u-1', waivedAt: '2026-11-28T10:00:00Z' }],
    pacReportId: 'p-1', pacFail: 3, pacPdfUaErrorsAttested: 0,
    pacWaivers: [{ check: 'Synthetic contrast check', count: 3, reason: 'Decorative text', waivedById: 'u-1', waivedAt: '2026-11-28T10:00:00Z' }],
    revokedAt: null, revokedById: null, revokedReason: null,
    ...over,
  };
}

function load(s: CertificationState, a: JobExternalAcrobatReport | null = acrobat(), p: JobExternalPacReport | null = pac()) {
  cert.getCertification.mockResolvedValue(s);
  acrobatSvc.getAcrobatReport.mockResolvedValue(a);
  getPac.mockResolvedValue(p);
}

const renderModal = (props: Partial<React.ComponentProps<typeof CertificationModal>> = {}) =>
  render(<CertificationModal isOpen onClose={vi.fn()} jobId="job-1" {...props} />);

function tickAllAttestations() {
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
}

describe('CertificationModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The certify form's draft persists in sessionStorage per jobId (see
    // CertifyForm) -- clear it so one test's in-progress draft can't leak
    // into the next test reusing the same jobId.
    sessionStorage.clear();
  });

  it('certifies with the four attestations, an Acrobat waiver and WCAG-side PAC waivers', async () => {
    load(state());
    cert.certifyJob.mockResolvedValue(certification());
    renderModal();

    expect(await screen.findByText('PAC waivers (WCAG-side failures only)')).toBeInTheDocument();
    expect(screen.getAllByText('Matches the current remediated PDF.')).toHaveLength(2);
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);

    tickAllAttestations();
    fireEvent.change(screen.getByLabelText('Waiver reason: Tab order · Page Content'), { target: { value: 'Known false positive' } });
    fireEvent.change(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)'), { target: { value: '0' } });

    const first = screen.getByRole('group', { name: 'PAC waiver 1' });
    fireEvent.change(within(first).getByLabelText('WCAG check (as named in PAC)'), { target: { value: 'Synthetic contrast check' } });
    fireEvent.change(within(first).getByLabelText('Count'), { target: { value: '2' } });
    fireEvent.change(within(first).getByLabelText('Reason'), { target: { value: 'Decorative text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add PAC waiver' }));
    const second = screen.getByRole('group', { name: 'PAC waiver 2' });
    fireEvent.change(within(second).getByLabelText('WCAG check (as named in PAC)'), { target: { value: 'Synthetic heading check' } });
    fireEvent.change(within(second).getByLabelText('Count'), { target: { value: '1' } });
    fireEvent.change(within(second).getByLabelText('Reason'), { target: { value: 'Visual-only heading' } });
    expect(screen.getByText(/Waived: 3 of 3 failed occurrence/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: 'Spot-checked chapters 1-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Certify PDF' }));

    await waitFor(() => expect(cert.certifyJob).toHaveBeenCalledWith('job-1', {
      attestations: { allAcrobatChecksRun: true, altTextReviewedEveryFigure: true, readingOrderSpotChecked: true, bookmarksAndTitleChecked: true },
      acrobatNotes: 'Spot-checked chapters 1-3',
      acrobatWaivers: [{ ruleKey: 'TabOrder', reason: 'Known false positive' }],
      pacPdfUaErrors: 0,
      pacWaivers: [
        { check: 'Synthetic contrast check', count: 2, reason: 'Decorative text' },
        { check: 'Synthetic heading check', count: 1, reason: 'Visual-only heading' },
      ],
    }));
    expect(cert.getCertification).toHaveBeenCalledTimes(2);
  });

  it('requires all four attestations before sending anything', async () => {
    load(state(), acrobat({ failed: 0, failedRules: [] }), pac({ fail: 0 }));
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: 'Certify PDF' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Tick all four Acrobat Pro checks to certify.');
    expect(cert.certifyJob).not.toHaveBeenCalled();
  });

  it('requires a waiver reason for every failed Acrobat rule', async () => {
    load(state(), acrobat(), pac({ fail: 0 }));
    renderModal();

    await screen.findByRole('button', { name: 'Certify PDF' });
    tickAllAttestations();
    fireEvent.change(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Certify PDF' }));

    expect(screen.getByRole('alert')).toHaveTextContent(/waiver reason .* "Tab order"/);
    expect(cert.certifyJob).not.toHaveBeenCalled();
  });

  it('blocks a PDF/UA error count above 0 on screen', async () => {
    load(state(), acrobat({ failed: 0, failedRules: [] }), pac({ fail: 0 }));
    renderModal();

    await screen.findByRole('button', { name: 'Certify PDF' });
    tickAllAttestations();
    const ua = screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)');
    fireEvent.change(ua, { target: { value: '2' } });

    expect(screen.getByText(/Must be 0 to certify/)).toBeInTheDocument();
    expect(ua).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Certify PDF' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Certify PDF' }));
    expect(cert.certifyJob).not.toHaveBeenCalled();

    fireEvent.change(ua, { target: { value: '0' } });
    expect(screen.queryByText(/Must be 0 to certify/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Certify PDF' })).toBeEnabled();
  });

  it('lists every unmet rule the backend reports', async () => {
    load(state(), acrobat({ failed: 0, failedRules: [] }), pac({ fail: 0 }));
    cert.certifyJob.mockRejectedValue(new AxiosError('Unprocessable', '422', undefined, undefined, {
      status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
      data: { success: false, error: { code: 'CERTIFICATION_BLOCKED', message: 'blocked', details: { problems: [
        { code: 'PAC_PDFUA_ERRORS', message: 'PAC must show 0 PDF/UA errors for the current file.' },
        { code: 'ACROBAT_CHECKS_SKIPPED', message: 'The Acrobat report skipped 2 check(s).' },
      ] } } },
    }));
    renderModal();

    await screen.findByRole('button', { name: 'Certify PDF' });
    tickAllAttestations();
    fireEvent.change(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Certify PDF' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Certification is blocked:');
    expect(alert).toHaveTextContent('PAC must show 0 PDF/UA errors for the current file.');
    expect(alert).toHaveTextContent('The Acrobat report skipped 2 check(s).');
  });

  it('flags evidence made against an earlier PDF and holds the form back', async () => {
    load(state(), acrobat({ remediatedSha256: 'b'.repeat(64) }), null);
    const onOpenAcrobatReport = vi.fn();
    renderModal({ onOpenAcrobatReport });

    expect(await screen.findByText(/Made against an earlier version of the remediated PDF/)).toBeInTheDocument();
    expect(screen.getByText('Not uploaded.')).toBeInTheDocument();
    expect(screen.getByText('Upload both reports for the current remediated PDF to certify it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Certify PDF' })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]);
    expect(onOpenAcrobatReport).toHaveBeenCalled();
  });

  it("holds the form back when the PAC report's counts couldn't be read, and shows no zeros", async () => {
    load(state(), acrobat(), pac({ countsStatus: 'unreadable', countsError: 'no-counts-table', fail: null, pass: null }));
    renderModal();

    expect(await screen.findByText("Couldn't read counts from this report. Upload PAC's PDF/UA report (the PDF PAC exports) again.")).toBeInTheDocument();
    expect(screen.queryByText(/Failed 0/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Certify PDF' })).not.toBeInTheDocument();
    expect(screen.getByText('Upload both reports for the current remediated PDF to certify it.')).toBeInTheDocument();
  });

  it('never certifies on a PAC report uploaded before counts were read from the file', async () => {
    load(state(), acrobat(), pac({ countsStatus: undefined, fail: 0, pass: 0 }));
    renderModal();

    expect(await screen.findByText("Couldn't read counts from this report. Upload PAC's PDF/UA report (the PDF PAC exports) again.")).toBeInTheDocument();
    expect(screen.queryByText('Failed 0 (occurrences) · Passed 0')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Certify PDF' })).not.toBeInTheDocument();
  });

  it('shows an active certification with its waivers and revokes it with a reason', async () => {
    load(state({ active: certification(), history: [certification()] }));
    cert.revokeCertification.mockResolvedValue();
    renderModal();

    expect(await screen.findByText(/Certified on/)).toBeInTheDocument();
    expect(screen.getByText(/Known false positive/)).toBeInTheDocument();
    expect(screen.getByText(/PAC waivers, WCAG-side/)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic contrast check/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke certification' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason (at least 5 characters).');
    expect(cert.revokeCertification).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Why are you revoking it?'), { target: { value: 'Wrong PAC report attached' } });
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(cert.revokeCertification).toHaveBeenCalledWith('job-1', 'Wrong PAC report attached'));
    await waitFor(() => expect(cert.getCertification).toHaveBeenCalledTimes(2));
  });

  it('keeps showing an existing certification whose PAC report predates reading counts, with no re-upload prompt', async () => {
    load(state({ active: certification(), history: [certification()] }), acrobat(), pac({ countsStatus: undefined, fail: 0, pass: 0 }));
    renderModal();

    expect(await screen.findByText(/Certified on/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't read counts/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke certification' })).toBeInTheDocument();
  });

  it('is view-only for a viewer who cannot act, and shows why earlier certifications ended', async () => {
    load(state({
      viewerCanAct: false,
      history: [certification({ id: 'c-0', revokedAt: '2026-11-28T12:00:00Z', revokedReason: 'pdf-changed' })],
    }));
    renderModal();

    expect(await screen.findByText('Not certified. The job owner or their Team Leader certifies it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Certify PDF' })).not.toBeInTheDocument();
    expect(screen.getByText('Earlier certifications (1)')).toBeInTheDocument();
    expect(screen.getByText('The remediated PDF changed after certification.')).toBeInTheDocument();
  });

  it('says there is nothing to certify without a remediated PDF', async () => {
    load(state({ currentRemediatedSha256: null }), null, null);
    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent('This job has no remediated PDF yet');
    expect(screen.queryByRole('button', { name: 'Certify PDF' })).not.toBeInTheDocument();
  });

  describe('in-progress draft', () => {
    it('keeps the attestations, PDF/UA error count and notes after the modal is closed and reopened', async () => {
      load(state(), acrobat({ failed: 0, failedRules: [] }), pac({ fail: 0 }));
      const onClose = vi.fn();
      const { rerender } = render(<CertificationModal isOpen onClose={onClose} jobId="job-1" />);

      await screen.findByRole('button', { name: 'Certify PDF' });
      tickAllAttestations();
      fireEvent.change(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)'), { target: { value: '0' } });
      fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: 'Draft note' } });

      // Dialog unmounts its content while closed (see Dialog.tsx), so this
      // exercises the real loss-of-state path, not just a visual hide.
      rerender(<CertificationModal isOpen={false} onClose={onClose} jobId="job-1" />);
      rerender(<CertificationModal isOpen onClose={onClose} jobId="job-1" />);

      await screen.findByRole('button', { name: 'Certify PDF' });
      expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(4);
      expect(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)')).toHaveValue(0);
      expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Draft note');
    });

    it('clears the draft once certification succeeds, so a fresh certify attempt starts blank', async () => {
      load(state(), acrobat({ failed: 0, failedRules: [] }), pac({ fail: 0 }));
      cert.certifyJob.mockResolvedValue(certification());
      renderModal();

      await screen.findByRole('button', { name: 'Certify PDF' });
      tickAllAttestations();
      fireEvent.change(screen.getByLabelText('PDF/UA errors shown by PAC (must be 0)'), { target: { value: '0' } });
      fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: 'Draft note' } });
      fireEvent.click(screen.getByRole('button', { name: 'Certify PDF' }));

      await waitFor(() => expect(cert.certifyJob).toHaveBeenCalled());
      // reload() remounts CertifyForm (key={reloadKey}) -- confirms the just-
      // submitted draft was cleared, not echoed back into the fresh mount.
      await waitFor(() => expect(cert.getCertification).toHaveBeenCalledTimes(2));
      expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(4);
      expect(screen.getByLabelText('Notes (optional)')).toHaveValue('');
    });
  });
});
