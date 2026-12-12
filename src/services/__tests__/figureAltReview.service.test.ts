import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api', () => ({ api: { get: vi.fn(), put: vi.fn() } }));

import { api } from '../api';
import { getFigures, updateFigureAlt, updateFigureShortAlt } from '../figureAltReview.service';

const mockGet = vi.mocked(api.get);
const mockPut = vi.mocked(api.put);

describe('figureAltReview.service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists figures and saves an alt through the PDF-writing endpoint', async () => {
    mockGet.mockResolvedValue({ data: { data: { figures: [{ ref: '1-0' }] } } });
    mockPut.mockResolvedValue({ data: { data: { ref: '1-0' } } });
    await expect(getFigures('job/1')).resolves.toEqual([{ ref: '1-0' }]);
    expect(mockGet).toHaveBeenCalledWith('/pdf/job%2F1/figures');
    await updateFigureAlt('job-1', '1-0', { alt: 'Synthetic alt' });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job-1/figures/1-0/alt', { alt: 'Synthetic alt' });
  });

  it('stores a short alt through the database-only endpoint (PR J)', async () => {
    mockPut.mockResolvedValue({ data: { data: { ref: '1-0', shortAlt: 'Synthetic short alt', pdfWritten: false } } });
    await expect(updateFigureShortAlt('job-1', '1-0', { shortAlt: 'Synthetic short alt' }))
      .resolves.toEqual({ ref: '1-0', shortAlt: 'Synthetic short alt', pdfWritten: false });
    expect(mockPut).toHaveBeenCalledWith('/pdf/job-1/figures/1-0/short-alt', { shortAlt: 'Synthetic short alt' });
  });
});
