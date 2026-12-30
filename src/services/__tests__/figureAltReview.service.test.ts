import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api', () => ({ api: { get: vi.fn(), put: vi.fn() } }));

import { api } from '../api';
import { decideFigureReview, getFigures, updateFigureAlt, updateFigureShortAlt } from '../figureAltReview.service';

const mockGet = vi.mocked(api.get);
const mockPut = vi.mocked(api.put);

describe('figureAltReview.service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists figures and saves an alt through the PDF-writing endpoint', async () => {
    mockGet.mockResolvedValue({ data: { data: { figures: [{ ref: '1-0' }] } } });
    mockPut.mockResolvedValue({ data: { data: { ref: '1-0' } } });
    // An older response without orphanedReviews reads as none.
    await expect(getFigures('job/1')).resolves.toEqual({ figures: [{ ref: '1-0' }], orphanedReviews: [] });
    expect(mockGet).toHaveBeenCalledWith('/pdf/job%2F1/figures');
    await updateFigureAlt('job-1', '1-0', { alt: 'Synthetic alt' });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job-1/figures/1-0/alt', { alt: 'Synthetic alt' });
  });

  it('returns the orphaned reviews with the figures', async () => {
    const orphan = { imageId: 'figure_p3_2', cause: 'OTHER', pageNumber: 3, pending: true };
    mockGet.mockResolvedValue({ data: { data: { figures: [], orphanedReviews: [orphan] } } });
    await expect(getFigures('job-1')).resolves.toEqual({ figures: [], orphanedReviews: [orphan] });
  });

  it('records a review decision by the review id, URL-encoded (D7)', async () => {
    mockPut.mockResolvedValue({ data: { data: { imageId: 'img_p2_a.b', decision: 'kept' } } });
    await expect(decideFigureReview('job/1', 'img_p2_a.b/c', { decision: 'kept' }))
      .resolves.toEqual({ imageId: 'img_p2_a.b', decision: 'kept' });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job%2F1/figure-reviews/img_p2_a.b%2Fc/decision', { decision: 'kept' });
  });

  it('stores a short alt through the database-only endpoint (PR J)', async () => {
    mockPut.mockResolvedValue({ data: { data: { ref: '1-0', shortAlt: 'Synthetic short alt', pdfWritten: false } } });
    await expect(updateFigureShortAlt('job-1', '1-0', { shortAlt: 'Synthetic short alt' }))
      .resolves.toEqual({ ref: '1-0', shortAlt: 'Synthetic short alt', pdfWritten: false });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job-1/figures/1-0/short-alt', { shortAlt: 'Synthetic short alt' });
  });
});
