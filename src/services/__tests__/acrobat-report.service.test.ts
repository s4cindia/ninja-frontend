import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { api } from '../api';
import {
  countsRequiredParse,
  confirmAcrobatReportUpload,
  getAcrobatReport,
  uploadAcrobatReportFile,
} from '../acrobat-report.service';

vi.mock('../api', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

function axiosError(status: number, body: unknown): AxiosError {
  return new AxiosError('Request failed', String(status), undefined, undefined, {
    status, statusText: '', headers: {}, config: { headers: new AxiosHeaders() }, data: body,
  });
}

describe('acrobat-report.service', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('presigns, then PUTs the file as text/html to the staging URL, and returns the uploadId', async () => {
    vi.mocked(api.post).mockResolvedValue({
      data: { data: { uploadUrl: 'https://s3.example/staging', expiresIn: 900, contentType: 'text/html', uploadId: 'u-1' } },
    });
    fetchMock.mockResolvedValue({ ok: true });
    const file = new File(['<html>synthetic</html>'], 'synthetic-report.html', { type: 'text/html' });

    await expect(uploadAcrobatReportFile('job-1', file)).resolves.toEqual({ uploadId: 'u-1' });

    expect(api.post).toHaveBeenCalledWith('/pdf/job-1/acrobat-report/upload-url', { filename: 'synthetic-report.html' });
    expect(fetchMock).toHaveBeenCalledWith('https://s3.example/staging', {
      method: 'PUT', headers: { 'Content-Type': 'text/html' }, body: file,
    });
  });

  it('throws when the S3 PUT fails', async () => {
    vi.mocked(api.post).mockResolvedValue({
      data: { data: { uploadUrl: 'https://s3.example/staging', expiresIn: 900, contentType: 'text/html', uploadId: 'u-1' } },
    });
    fetchMock.mockResolvedValue({ ok: false, status: 403 });
    await expect(uploadAcrobatReportFile('job-1', new File(['x'], 'r.html'))).rejects.toThrow('S3 upload failed: 403');
  });

  it('confirms with operator counts only when given', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { report: {}, parse: {} } } });
    await confirmAcrobatReportUpload('job-1', { uploadId: 'u-1', originalFileName: 'r.html' });
    expect(api.post).toHaveBeenLastCalledWith('/pdf/job-1/acrobat-report/confirm', { uploadId: 'u-1', originalFileName: 'r.html' });
  });

  it('returns null when no report is attached', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { success: true, data: null } });
    await expect(getAcrobatReport('job-1')).resolves.toBeNull();
  });

  describe('countsRequiredParse', () => {
    const parse = { trusted: false, counts: null, failedRules: [], rules: [], warnings: ['Summary not found'] };

    it('returns the parse from a 422 ACROBAT_REPORT_COUNTS_REQUIRED', () => {
      const err = axiosError(422, { success: false, error: { code: 'ACROBAT_REPORT_COUNTS_REQUIRED', message: 'm', details: { parse } } });
      expect(countsRequiredParse(err)).toEqual(parse);
    });

    it('returns null for any other error', () => {
      expect(countsRequiredParse(axiosError(422, { error: { code: 'VALIDATION_ERROR' } }))).toBeNull();
      expect(countsRequiredParse(axiosError(400, { error: { code: 'ACROBAT_REPORT_COUNTS_REQUIRED' } }))).toBeNull();
      expect(countsRequiredParse(new Error('network'))).toBeNull();
    });
  });
});
