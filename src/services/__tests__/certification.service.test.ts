import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';

vi.mock('../api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import { api } from '../api';
import type { CertifyJobBody } from '../certification.service';
import {
  acrobatRuleKey,
  certificationBlockedProblems,
  certifyJob,
  describeRevokeReason,
  getCertification,
  revokeCertification,
} from '../certification.service';

const mockGet = vi.mocked(api.get);
const mockPost = vi.mocked(api.post);

function axiosError(status: number, data: unknown) {
  return new AxiosError('fail', String(status), undefined, undefined, {
    status, statusText: '', headers: {}, config: { headers: new AxiosHeaders() }, data,
  });
}

describe('certification.service', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads, certifies and revokes on the job certification endpoints', async () => {
    mockGet.mockResolvedValue({ data: { data: { active: null, history: [], currentRemediatedSha256: null, viewerCanAct: true } } });
    mockPost.mockResolvedValue({ data: { data: { id: 'c-1' } } });

    await expect(getCertification('job 1')).resolves.toMatchObject({ viewerCanAct: true });
    expect(mockGet).toHaveBeenCalledWith('/pdf/job%201/certification');

    const body: CertifyJobBody = {
      attestations: { allAcrobatChecksRun: true, altTextReviewedEveryFigure: true, readingOrderSpotChecked: true, bookmarksAndTitleChecked: true } as const,
      acrobatWaivers: [], pacPdfUaErrors: 0, pacWaivers: [],
    };
    await certifyJob('job-1', body);
    expect(mockPost).toHaveBeenCalledWith('/pdf/job-1/certification', body);

    await revokeCertification('job-1', 'PDF re-opened');
    expect(mockPost).toHaveBeenCalledWith('/pdf/job-1/certification/revoke', { reason: 'PDF re-opened' });
  });

  it('returns the problems of a 422 CERTIFICATION_BLOCKED, and null for anything else', () => {
    const problems = [{ code: 'PAC_PDFUA_ERRORS', message: 'PAC must show 0 PDF/UA errors for the current file.' }];
    expect(certificationBlockedProblems(axiosError(422, { error: { code: 'CERTIFICATION_BLOCKED', details: { problems } } }))).toEqual(problems);
    expect(certificationBlockedProblems(axiosError(422, { error: { code: 'VALIDATION_ERROR' } }))).toBeNull();
    expect(certificationBlockedProblems(axiosError(409, { error: { code: 'CERTIFICATION_BLOCKED' } }))).toBeNull();
    expect(certificationBlockedProblems(new Error('x'))).toBeNull();
  });

  it('keys Acrobat rules by id, else by category / rule (as the backend does)', () => {
    expect(acrobatRuleKey({ ruleId: 'TabOrder', category: 'Page Content', rule: 'Tab order' })).toBe('TabOrder');
    expect(acrobatRuleKey({ ruleId: null, category: 'Tables', rule: 'Headers' })).toBe('Tables / Headers');
  });

  it('describes revoke reasons in words', () => {
    expect(describeRevokeReason('pdf-changed')).toBe('The remediated PDF changed after certification.');
    expect(describeRevokeReason('manual: wrong report')).toBe('Revoked by hand: wrong report');
    expect(describeRevokeReason(null)).toBe('Revoked.');
  });
});
