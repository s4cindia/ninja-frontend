import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import {
  epubFromPdfService,
  EpubCoverTooLargeError,
  type EpubCoverUpdateResult,
  type EpubMetadataState,
} from '@/services/epub-from-pdf.service';
import { CoverSection, type CoverSectionProps } from './EpubCoverSection';
import { metadataState } from './testFixtures';

vi.mock('@/services/epub-from-pdf.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/epub-from-pdf.service')>('@/services/epub-from-pdf.service');
  return {
    ...actual,
    epubFromPdfService: { uploadEpubCover: vi.fn(), resetEpubCover: vi.fn(), updateEpubMetadata: vi.fn(), generateEpub: vi.fn() },
  };
});

const svc = vi.mocked(epubFromPdfService);
const CONFIRMED = { byId: 'leader-1', at: '2026-12-10T10:00:00Z' };
const CHANGED = { rebuildRequired: true, message: 'The cover changed. Rebuild the EPUB to put it in, then confirm the cover.' };
const PREVIEW = 'https://example.test/cover.png';

const UPLOADED_COVER = { source: 'upload' as const, fileId: 'f-1', confirmed: null, rebuildRequired: true, previewUrl: PREVIEW };
const uploaded = ({ cover, ...over }: Parameters<typeof metadataState>[0] = {}) => metadataState({
  viewerCanConfirm: true,
  ...over,
  cover: { ...UPLOADED_COVER, ...cover },
});
const result = (state: EpubMetadataState): EpubCoverUpdateResult => ({ ...state, coverChange: CHANGED });

function axios422(code: string, message: string) {
  return new AxiosError('Unprocessable', '422', undefined, undefined, {
    status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code, message } },
  });
}

function setup(metadata: EpubMetadataState, extra: Partial<CoverSectionProps> = {}) {
  const onUpdated = vi.fn();
  const announce = vi.fn();
  render(<CoverSection jobId="job-1" metadata={metadata} onUpdated={onUpdated} announce={announce} {...extra} />);
  return { onUpdated, announce };
}

const png = (name = 'cover.png') => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' });
const chooseFile = (file: File) => fireEvent.change(screen.getByLabelText('Upload a cover (JPEG or PNG)'), { target: { files: [file] } });

beforeEach(() => vi.clearAllMocks());

describe('CoverSection', () => {
  it('shows the current cover, its source and confirmation', () => {
    setup(uploaded({ cover: {
      latestBuild: { source: 'upload', fileId: 'f-1', sha256: 'b'.repeat(64), mediaType: 'image/jpeg', width: 1200, height: 1800 },
      rebuildRequired: false, confirmed: CONFIRMED,
    } }));
    expect(screen.getByRole('img', { name: 'Preview of the current cover' })).toHaveAttribute('src', PREVIEW);
    expect(screen.getByText("The publisher's uploaded cover.")).toBeInTheDocument();
    expect(screen.getByText(/1200×1800 px, JPEG/)).toBeInTheDocument();
    expect(screen.getByText(/Confirmed by user leader-1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm cover' })).toBeDisabled();
    expect(screen.queryByText(/Rebuild required/)).not.toBeInTheDocument();
  });

  it('has a labelled file input described by the limits, and Upload waits for a file', () => {
    setup(uploaded());
    const input = screen.getByLabelText('Upload a cover (JPEG or PNG)');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAccessibleDescription(/at least 1000 px on the long side/);
    expect(screen.getByRole('button', { name: 'Upload cover' })).toBeDisabled();
  });

  it('uploads a cover, announces each step and the result', async () => {
    const next = uploaded();
    svc.uploadEpubCover.mockImplementation(async (_job, _file, onStep) => {
      onStep?.('uploading');
      onStep?.('checking');
      return result(next);
    });
    const { onUpdated, announce } = setup(metadataState({ viewerCanConfirm: true }));
    const file = png();
    chooseFile(file);
    fireEvent.click(screen.getByRole('button', { name: 'Upload cover' }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(next));
    expect(svc.uploadEpubCover).toHaveBeenCalledWith('job-1', file, expect.any(Function));
    expect(announce).toHaveBeenCalledWith('Uploading the cover…');
    expect(announce).toHaveBeenCalledWith('Checking the cover…');
    expect(announce).toHaveBeenLastCalledWith(CHANGED.message);
    // The response's coverChange isn't part of the stored state.
    expect(onUpdated.mock.calls[0][0]).not.toHaveProperty('coverChange');
  });

  it.each([
    ['COVER_TOO_SMALL', 'The cover is 800x600 px; it needs at least 1000 px on its long side and 400 px on its short side.'],
    ['COVER_COLOUR_SPACE', 'The cover is CMYK; reading systems show CMYK images wrongly. Export it as RGB.'],
    ['COVER_TOO_LARGE', 'The cover is 11000x200 px; the limits are 10000 px a side and 40000000 pixels.'],
  ])("shows the API's %s message and keeps the previous cover", async (code, message) => {
    svc.uploadEpubCover.mockRejectedValue(axios422(code, message));
    const { onUpdated, announce } = setup(uploaded());
    chooseFile(png());
    fireEvent.click(screen.getByRole('button', { name: 'Upload cover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`${message} The previous cover is kept.`);
    expect(onUpdated).not.toHaveBeenCalled();
    expect(announce).toHaveBeenLastCalledWith('The cover was not accepted.');
  });

  it('reports a file over the size limit before sending it', async () => {
    svc.uploadEpubCover.mockRejectedValue(new EpubCoverTooLargeError(12 * 1024 * 1024, 10 * 1024 * 1024));
    setup(uploaded());
    chooseFile(png());
    fireEvent.click(screen.getByRole('button', { name: 'Upload cover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The cover is 12.0 MB; the limit is 10 MB.');
  });

  it('refuses a file that is not a JPEG or PNG without calling the API', () => {
    setup(uploaded());
    chooseFile(new File(['x'], 'cover.gif', { type: 'image/gif' }));
    fireEvent.click(screen.getByRole('button', { name: 'Upload cover' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The cover must be a .jpg, .jpeg or .png file.');
    expect(svc.uploadEpubCover).not.toHaveBeenCalled();
  });

  it('goes back to page 1 through DELETE /epub-cover', async () => {
    const next = metadataState({ viewerCanConfirm: true, cover: { rebuildRequired: true } });
    svc.resetEpubCover.mockResolvedValue(result(next));
    const { onUpdated, announce } = setup(uploaded());
    fireEvent.click(screen.getByRole('button', { name: 'Use page 1 instead' }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(next));
    expect(svc.resetEpubCover).toHaveBeenCalledWith('job-1');
    expect(announce).toHaveBeenCalledWith(CHANGED.message);
  });

  it('offers "Use page 1 instead" only for an uploaded cover', () => {
    setup(metadataState({ viewerCanConfirm: true }));
    expect(screen.queryByRole('button', { name: 'Use page 1 instead' })).not.toBeInTheDocument();
  });

  it('lets a Team Leader confirm the cover', async () => {
    const next = uploaded({ cover: { confirmed: CONFIRMED, rebuildRequired: false } });
    svc.updateEpubMetadata.mockResolvedValue(next);
    const { onUpdated, announce } = setup(uploaded({ cover: { rebuildRequired: false } }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cover' }));
    await waitFor(() => expect(svc.updateEpubMetadata).toHaveBeenCalledWith('job-1', { confirmCover: true }));
    expect(onUpdated).toHaveBeenCalledWith(next);
    expect(announce).toHaveBeenCalledWith('Cover confirmed.');
  });

  it("shows the API's message when the cover can't be confirmed yet", async () => {
    svc.updateEpubMetadata.mockRejectedValue(axios422('COVER_NOT_RENDERED', 'Page 1 is rendered as the cover when the EPUB is built: build it, then confirm the cover.'));
    setup(metadataState({ viewerCanConfirm: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Page 1 is rendered as the cover when the EPUB is built');
  });

  it('shows no upload, reset or confirm controls to someone who may not change the cover', () => {
    setup(uploaded({ viewerCanConfirm: false, cover: { confirmed: CONFIRMED } }));
    expect(screen.queryByLabelText('Upload a cover (JPEG or PNG)')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use page 1 instead' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm cover' })).not.toBeInTheDocument();
    expect(screen.getByText(/can change or confirm the cover/)).toBeInTheDocument();
    expect(screen.getByText(/Confirmed by user leader-1/)).toBeInTheDocument();
  });

  it('rebuilds from the "Rebuild required" notice', async () => {
    svc.generateEpub.mockResolvedValue(undefined as never);
    const onRebuilt = vi.fn();
    const { announce } = setup(uploaded(), { rebuild: { canRebuild: true, onRebuilt } });
    expect(screen.getByText(/Rebuild required/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Rebuild EPUB' }));
    await waitFor(() => expect(onRebuilt).toHaveBeenCalled());
    expect(svc.generateEpub).toHaveBeenCalledWith('job-1');
    expect(announce).toHaveBeenCalledWith('The EPUB rebuild has started.');
  });

  it('disables Rebuild when a build cannot start, and has none without a rebuild action', () => {
    setup(uploaded(), { rebuild: { canRebuild: false, onRebuilt: vi.fn() } });
    expect(screen.getByRole('button', { name: 'Rebuild EPUB' })).toBeDisabled();
  });

  it('shows the notice without a Rebuild button when the modal has no rebuild action', () => {
    setup(uploaded());
    expect(screen.getByText(/Rebuild required/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rebuild EPUB' })).not.toBeInTheDocument();
  });
});
