/**
 * Synthetic data only: checksum-valid synthetic ISBNs (9780306406157,
 * 9781861972712), no real titles.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';
import { AccessibleEpubModal } from './AccessibleEpubModal';
import { buildState, metadataState, NO_BUILDS } from './epub/testFixtures';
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
      getEpubMetadata: vi.fn(),
      updateEpubMetadata: vi.fn(),
      getEpubBuild: vi.fn(),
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
  // Phase 2 parts (tested in epub/*.test.tsx).
  svc.getEpubMetadata.mockResolvedValue(metadataState());
  svc.getEpubBuild.mockResolvedValue(NO_BUILDS);
}

function axios422(code: string, details: object) {
  return new AxiosError('Unprocessable', '422', undefined, undefined, {
    status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code, message: 'blocked', details } },
  });
}

const renderModal = () => render(<MemoryRouter><AccessibleEpubModal isOpen onClose={vi.fn()} jobId="job-1" /></MemoryRouter>);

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
    // In plain words, with where to fix it (PR H).
    expect(alert).toHaveTextContent("The EPUB edition's ISBN must be set (job Settings).");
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

  it('shows the Phase 2 sections, announces a confirmation and re-reads the release blockers', async () => {
    load(generation(), release({ blockers: [{ code: 'PUBLICATION_NOT_CONFIRMED', message: 'raw' }] }));
    svc.getEpubMetadata.mockResolvedValue(metadataState({ viewerCanConfirm: true }));
    svc.updateEpubMetadata.mockResolvedValue(metadataState({ viewerCanConfirm: true, publicationConfirmed: { byId: 'leader-1', at: '2026-12-10T10:00:00Z' } }));
    renderModal();

    for (const name of ['Build status', 'Publication', 'Hazards', 'Accessibility summary', 'Cover', 'Accessibility features']) {
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument();
    }
    expect(screen.getByText('The creators and publisher must be confirmed (Publication, above).')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm creators and publisher' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Creators and publisher confirmed.'));
    await waitFor(() => expect(svc.getEpubRelease).toHaveBeenCalledTimes(2));
  });

  it('still shows generation and release when the publication settings fail to load', async () => {
    load(generation(), release());
    svc.getEpubMetadata.mockRejectedValue(new Error('Network down'));
    renderModal();
    expect(await screen.findByText('Network down')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Build status' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Publication' })).not.toBeInTheDocument();
  });

  it('rebuilds from the cover notice and reloads the modal (PR I)', async () => {
    load(generation({ canGenerate: true }), release());
    svc.getEpubMetadata.mockResolvedValue(metadataState({ viewerCanConfirm: true, cover: { rebuildRequired: true } }));
    svc.generateEpub.mockResolvedValue(undefined as never);
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: 'Rebuild EPUB' }));
    await waitFor(() => expect(svc.generateEpub).toHaveBeenCalledWith('job-1'));
    await waitFor(() => expect(svc.getEpubMetadata).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('status')).toHaveTextContent('The EPUB rebuild has started.');
  });

  describe('build-status polling (ninja-backend already exposes getEpubBuild)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('re-fetches the build and generation state every 3s while the latest build is queued or running', async () => {
      load(generation({ canGenerate: true }), release());
      svc.getEpubBuild.mockResolvedValue(buildState({ status: 'RUNNING' }));
      renderModal();

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(1);
      expect(svc.getEpubGeneration).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('epub-generation-status')).toHaveTextContent('Building…');
      expect(screen.getByRole('button', { name: 'Generate EPUB' })).toBeDisabled();

      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(2);
      expect(svc.getEpubGeneration).toHaveBeenCalledTimes(2);

      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(3);
    });

    it('stops polling once the build finishes, re-enables Generate EPUB and announces the outcome', async () => {
      load(generation({ canGenerate: true }), release());
      svc.getEpubBuild
        .mockResolvedValueOnce(buildState({ status: 'RUNNING' }))
        .mockResolvedValueOnce(buildState({ status: 'SUCCEEDED' }));
      renderModal();

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByTestId('epub-generation-status')).toHaveTextContent('Building…');

      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('epub-generation-status')).toHaveTextContent('Ready to build.');
      expect(screen.getByRole('button', { name: 'Generate EPUB' })).not.toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent('The EPUB build finished successfully.');

      // The build is no longer active, so a further tick does not poll again.
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(2);
    });

    it('announces a failed build and leaves Generate EPUB enabled', async () => {
      load(generation({ canGenerate: true }), release());
      svc.getEpubBuild
        .mockResolvedValueOnce(buildState({ status: 'QUEUED' }))
        .mockResolvedValueOnce(buildState({ status: 'FAILED', errorMessage: 'The PDF could not be read.' }));
      renderModal();

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

      expect(screen.getByRole('status')).toHaveTextContent('The EPUB build failed.');
      expect(screen.getByTestId('epub-generation-status')).toHaveTextContent('Ready to build.');
      expect(screen.getByRole('button', { name: 'Generate EPUB' })).not.toBeDisabled();
    });

    it('stops polling once the modal is unmounted', async () => {
      load(generation({ canGenerate: true }), release());
      svc.getEpubBuild.mockResolvedValue(buildState({ status: 'RUNNING' }));
      const view = renderModal();

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(1);

      view.unmount();
      await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(1);
    });

    it('does not poll while there is no build, or the latest build already finished', async () => {
      load(generation({ canGenerate: true }), release());
      svc.getEpubBuild.mockResolvedValue(NO_BUILDS);
      renderModal();

      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(1);

      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(svc.getEpubBuild).toHaveBeenCalledTimes(1);
    });
  });
});
