import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';

vi.mock('../api', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

import { api } from '../api';
import {
  EpubCoverTooLargeError,
  resetEpubCover,
  uploadEpubCover,
  apiErrorOf,
  getEpubBuild,
  getEpubMetadata,
  updateEpubMetadata,
  epubBlockedReasons,
  generateEpub,
  getEpubGeneration,
  getEpubRelease,
  releaseEpub,
  withdrawEpubRelease,
} from '../epub-from-pdf.service';

const mockGet = vi.mocked(api.get);
const mockPost = vi.mocked(api.post);
const mockPut = vi.mocked(api.put);
const mockDelete = vi.mocked(api.delete);

function axiosError(status: number, data: unknown) {
  return new AxiosError('fail', String(status), undefined, undefined, {
    status, statusText: '', headers: {}, config: { headers: new AxiosHeaders() }, data,
  });
}

describe('epub-from-pdf.service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the generation and release endpoints', async () => {
    mockGet.mockResolvedValue({ data: { data: { ok: true } } });
    mockPost.mockResolvedValue({ data: { data: { released: true } } });

    await getEpubGeneration('job 1');
    expect(mockGet).toHaveBeenCalledWith('/pdf/job%201/epub-generation');
    await generateEpub('job-1');
    expect(mockPost).toHaveBeenCalledWith('/pdf/job-1/epub-generation');

    await getEpubRelease('job-1');
    expect(mockGet).toHaveBeenCalledWith('/pdf/job-1/epub-release');
    const checklist = { aceReportReviewed: true, epubSpotChecked: true, accessibilityMetadataChecked: true, isbnIsEpubEdition: true } as const;
    await releaseEpub('job-1', { checklist, notes: 'ok' });
    expect(mockPost).toHaveBeenCalledWith('/pdf/job-1/epub-release', { checklist, notes: 'ok' });
    await withdrawEpubRelease('job-1', 'Wrong cover image');
    expect(mockPost).toHaveBeenCalledWith('/pdf/job-1/epub-release/withdraw', { reason: 'Wrong cover image' });
  });

  it('reads the reasons from either 422, and nothing from other errors', () => {
    const reasons = [{ code: 'NOT_CERTIFIED', message: 'Certify the remediated PDF first.' }];
    expect(epubBlockedReasons(axiosError(422, { error: { code: 'EPUB_GENERATION_BLOCKED', details: { blockers: reasons } } }))).toEqual(reasons);
    expect(epubBlockedReasons(axiosError(422, { error: { code: 'EPUB_RELEASE_BLOCKED', details: { problems: reasons } } }))).toEqual(reasons);
    expect(epubBlockedReasons(axiosError(422, { error: { code: 'VALIDATION_ERROR' } }))).toBeNull();
    expect(epubBlockedReasons(axiosError(501, { error: { code: 'EPUB_CONVERTER_NOT_AVAILABLE' } }))).toBeNull();
    expect(epubBlockedReasons(new Error('x'))).toBeNull();
  });

  it('uses the epub-metadata and epub-build endpoints (Phase 2)', async () => {
    mockGet.mockResolvedValue({ data: { data: { ok: true } } });
    mockPut.mockResolvedValue({ data: { data: { saved: true } } });
    await expect(getEpubMetadata('job/1')).resolves.toEqual({ ok: true });
    expect(mockGet).toHaveBeenLastCalledWith('/pdf/job%2F1/epub-metadata');
    await expect(getEpubBuild('job-1')).resolves.toEqual({ ok: true });
    expect(mockGet).toHaveBeenLastCalledWith('/pdf/job-1/epub-build');
    await expect(updateEpubMetadata('job-1', { confirmHazards: true })).resolves.toEqual({ saved: true });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job-1/epub-metadata', { confirmHazards: true });
  });

  it("reads the API's error code and message", () => {
    expect(apiErrorOf(axiosError(422, { success: false, error: { code: 'HAZARDS_UNKNOWN', message: 'State the hazards.' } })))
      .toEqual({ status: 422, code: 'HAZARDS_UNKNOWN', message: 'State the hazards.' });
    expect(apiErrorOf(axiosError(500, 'oops'))).toBeNull();
    expect(apiErrorOf(new Error('x'))).toBeNull();
  });

  describe('cover upload (Phase 2, PR I)', () => {
    const file = (bytes: number) => new File([new Uint8Array(bytes)], 'cover.png', { type: 'image/png' });
    const presigned = { uploadUrl: 'https://storage.example.test/put', expiresIn: 1800, contentType: 'image/png', uploadId: 'u-1', maxBytes: 100 };

    it('presigns, PUTs the file with the signed content type, then confirms', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
      vi.stubGlobal('fetch', fetchMock);
      mockPost.mockResolvedValueOnce({ data: { data: presigned } }).mockResolvedValueOnce({ data: { data: { coverChange: { rebuildRequired: true, message: 'm' } } } });
      const steps: string[] = [];
      const f = file(10);

      await expect(uploadEpubCover('job-1', f, (s) => steps.push(s))).resolves.toEqual({ coverChange: { rebuildRequired: true, message: 'm' } });
      expect(mockPost).toHaveBeenNthCalledWith(1, '/pdf/job-1/epub-cover/upload-url', { filename: 'cover.png' });
      expect(fetchMock).toHaveBeenCalledWith(presigned.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: f });
      expect(mockPost).toHaveBeenNthCalledWith(2, '/pdf/job-1/epub-cover/confirm', { uploadId: 'u-1', originalFileName: 'cover.png' });
      expect(steps).toEqual(['uploading', 'checking']);
      vi.unstubAllGlobals();
    });

    it('refuses a file over maxBytes before uploading it', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      mockPost.mockResolvedValueOnce({ data: { data: presigned } });
      await expect(uploadEpubCover('job-1', file(101))).rejects.toBeInstanceOf(EpubCoverTooLargeError);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockPost).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    it('does not confirm when the storage PUT fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
      mockPost.mockResolvedValueOnce({ data: { data: presigned } });
      await expect(uploadEpubCover('job-1', file(10))).rejects.toThrow('storage answered 403');
      expect(mockPost).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    it('resets to page 1 with DELETE /epub-cover', async () => {
      mockDelete.mockResolvedValue({ data: { data: { reset: true } } });
      await expect(resetEpubCover('job-1')).resolves.toEqual({ reset: true });
      expect(mockDelete).toHaveBeenCalledWith('/pdf/job-1/epub-cover');
    });
  });
});
