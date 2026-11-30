/**
 * Synthetic data only: checksum-valid synthetic ISBNs (9780306406157,
 * 9781861972712), no real titles.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { AccessibleEpubModal } from './AccessibleEpubModal';
import {
  epubFromPdfService,
  getReleasedEpubDownloadUrl,
  type EpubGenerationState,
  type EpubReleaseState,
} from '@/services/epub-from-pdf.service';

vi.mock('@/services/epub-from-pdf.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/epub-from-pdf.service')>('@/services/epub-from-pdf.service');
  return {
    ...actual,
    getReleasedEpubDownloadUrl: vi.fn(),
    epubFromPdfService: {
      getEpubGeneration: vi.fn(),
      generateEpub: vi.fn(),
      getEpubRelease: vi.fn(),
      releaseEpub: vi.fn(),
      withdrawEpubRelease: vi.fn(),
    },
  };
});

const svc = vi.mocked(epubFromPdfService);
const ISBN = '9780306406157';
const OLD_ISBN = '9781861972712';
const CHECKLIST = { aceReportReviewed: true, epubSpotChecked: true, accessibilityMetadataChecked: true, isbnIsEpubEdition: true };
const NOT_BUILT = { code: 'EPUB_NOT_BUILT', message: 'No EPUB has been built from the current certification yet.' };
const NO_CONVERTER = { code: 'CONVERTER_NOT_AVAILABLE', message: 'EPUB generation is not available yet.' };

function generation(over: Partial<EpubGenerationState> = {}): EpubGenerationState {
  return { requested: true, certificationId: 'cert-1', converterAvailable: true, canGenerate: true, blockers: [], ...over };
}

function release(over: Partial<EpubReleaseState> = {}): EpubReleaseState {
  return { required: true, release: null, released: false, invalidReason: null, viewerCanRelease: false, blockers: [NOT_BUILT], viewerCanWithdraw: false, history: [], ...over };
}

const RELEASED = {
  releasedById: 'leader-1', releasedAt: '2026-11-29T10:00:00Z', certificationId: 'cert-1', isbn: ISBN,
  checklist: { ...CHECKLIST, notes: 'Spot-checked chapters 1-3' },
};

function load(g: EpubGenerationState, r: EpubReleaseState) {
  svc.getEpubGeneration.mockResolvedValue(g);
  svc.getEpubRelease.mockResolvedValue(r);
}

function axios422(code: string, details: object) {
  return new AxiosError('Unprocessable', '422', undefined, undefined, {
    status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code, message: 'blocked', details } },
  });
}

const renderModal = () => render(<AccessibleEpubModal isOpen onClose={vi.fn()} jobId="job-1" />);

describe('AccessibleEpubModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows why the EPUB cannot be built yet, with Generate disabled (Phase 0)', async () => {
    load(generation({ converterAvailable: false, canGenerate: false, blockers: [NO_CONVERTER] }), release());
    renderModal();

    expect(await screen.findByText('EPUB generation is not available yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate EPUB' })).toBeDisabled();
    expect(screen.getByText('No EPUB has been built from the current certification yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release EPUB' })).not.toBeInTheDocument();
  });

  it('regenerates on request and lists the reasons when the backend refuses', async () => {
    load(generation(), release());
    svc.generateEpub
      .mockRejectedValueOnce(axios422('EPUB_GENERATION_BLOCKED', { blockers: [{ code: 'NOT_CERTIFIED', message: 'Certify the remediated PDF first.' }] }))
      .mockResolvedValueOnce();
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: 'Generate EPUB' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Certify the remediated PDF first.');

    fireEvent.click(screen.getByRole('button', { name: 'Generate EPUB' }));
    await waitFor(() => expect(svc.generateEpub).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(svc.getEpubGeneration).toHaveBeenCalledTimes(2));
  });

  it('releases with all four checks, including the EPUB-edition ISBN one', async () => {
    load(generation(), release({ viewerCanRelease: true, blockers: [] }));
    svc.releaseEpub.mockResolvedValue(release({ released: true, release: RELEASED }));
    renderModal();

    expect(await screen.findByText(/EPUB edition's own ISBN/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release EPUB' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Tick all four checks to release the EPUB.');
    expect(svc.releaseEpub).not.toHaveBeenCalled();

    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    fireEvent.change(screen.getByLabelText('Notes (optional)'), { target: { value: 'Spot-checked chapters 1-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Release EPUB' }));

    await waitFor(() => expect(svc.releaseEpub).toHaveBeenCalledWith('job-1', { checklist: CHECKLIST, notes: 'Spot-checked chapters 1-3' }));
    await waitFor(() => expect(svc.getEpubRelease).toHaveBeenCalledTimes(2));
  });

  it('lists every reason the backend gives for refusing a release', async () => {
    load(generation(), release({ viewerCanRelease: true, blockers: [] }));
    svc.releaseEpub.mockRejectedValue(axios422('EPUB_RELEASE_BLOCKED', { problems: [
      { code: 'SAME_AS_CERTIFIER', message: 'You certified this PDF; someone else must release its EPUB.' },
      { code: 'ISBN_MISSING', message: 'Set the EPUB ISBN before release.' },
    ] }));
    renderModal();

    await screen.findByRole('button', { name: 'Release EPUB' });
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Release EPUB' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You certified this PDF; someone else must release its EPUB.');
    expect(alert).toHaveTextContent('Set the EPUB ISBN before release.');
  });

  it('shows a release, withdraws it with a reason, and lists the history', async () => {
    load(generation(), release({
      released: true, release: RELEASED, blockers: [], viewerCanWithdraw: true,
      history: [
        { type: 'released', userId: 'leader-1', at: '2026-11-29T10:00:00Z', certificationId: 'cert-1', isbn: ISBN, checklist: RELEASED.checklist, reason: null },
        { type: 'withdrawn', userId: 'leader-1', at: '2026-11-29T09:00:00Z', certificationId: 'cert-0', isbn: OLD_ISBN, checklist: null, reason: 'Wrong ISBN' },
      ],
    }));
    svc.withdrawEpubRelease.mockResolvedValue();
    renderModal();

    expect(await screen.findByText(/Released on .* \(ISBN 9780306406157\)/)).toBeInTheDocument();
    expect(screen.getByText('Release history (2)')).toBeInTheDocument();
    expect(screen.getByText('Reason: Wrong ISBN')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release EPUB' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw release' }));
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason (at least 5 characters).');
    expect(svc.withdrawEpubRelease).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Why are you withdrawing the release?'), { target: { value: 'Wrong cover image' } });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(svc.withdrawEpubRelease).toHaveBeenCalledWith('job-1', 'Wrong cover image'));
  });

  it('flags a release that no longer counts, and says whether release is required', async () => {
    load(generation(), release({
      required: false,
      release: RELEASED,
      released: false,
      invalidReason: 'The EPUB ISBN changed after release; release it again.',
      viewerCanWithdraw: true,
    }));
    renderModal();

    expect(await screen.findByRole('alert')).toHaveTextContent('The earlier release no longer counts: The EPUB ISBN changed after release');
    expect(screen.getByText(/Optional for your organisation/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw release' })).toBeInTheDocument();
  });

  it('hides Withdraw from a viewer who may not withdraw', async () => {
    load(generation(), release({ released: true, release: RELEASED, blockers: [], viewerCanWithdraw: false }));
    renderModal();

    expect(await screen.findByText(/Released on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw release' })).not.toBeInTheDocument();
  });

  it('shows the released file\u2019s SHA-256 and downloads the released EPUB', async () => {
    const sha = 'a'.repeat(64);
    load(generation(), release({ released: true, release: { ...RELEASED, fileId: 'released-file-1', sha256: sha }, blockers: [], viewerCanWithdraw: false }));
    vi.mocked(getReleasedEpubDownloadUrl).mockResolvedValue('https://example.test/signed');
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderModal();

    expect(await screen.findByTestId('released-file')).toHaveTextContent(`Released file SHA-256: ${sha}`);
    fireEvent.click(screen.getByRole('button', { name: 'Download released EPUB' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://example.test/signed', '_blank', 'noopener,noreferrer'));
    expect(getReleasedEpubDownloadUrl).toHaveBeenCalledWith('released-file-1');
    open.mockRestore();
  });

  it('shows no released file for a release recorded before files were kept', async () => {
    load(generation(), release({ released: true, release: RELEASED, blockers: [], viewerCanWithdraw: false }));
    renderModal();
    expect(await screen.findByText(/Released on/)).toBeInTheDocument();
    expect(screen.queryByTestId('released-file')).not.toBeInTheDocument();
  });
});
