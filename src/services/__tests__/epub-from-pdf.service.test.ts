import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';

vi.mock('../api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import { api } from '../api';
import {
  epubBlockedReasons,
  generateEpub,
  getEpubGeneration,
  getEpubRelease,
  releaseEpub,
  withdrawEpubRelease,
} from '../epub-from-pdf.service';

const mockGet = vi.mocked(api.get);
const mockPost = vi.mocked(api.post);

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
});
