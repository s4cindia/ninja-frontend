/**
 * Acrobat Pro accessibility report for a PDF job (EPUB-from-certified-PDF,
 * ninja-backend B2): the HTML report Acrobat's Accessibility Checker saves
 * with "Create accessibility report". It is evidence for certification.
 *
 * Flow: upload-url (presigned PUT, text/html, with an uploadId) → PUT the
 * file → confirm. The backend parses the report; when it can't read the
 * counts unambiguously, confirm answers 422 ACROBAT_REPORT_COUNTS_REQUIRED
 * with its best-effort parse, and the operator enters the counts and
 * confirms the same upload again with `operatorCounts`.
 */

import { isAxiosError } from 'axios';
import { api } from './api';

export const ACROBAT_REPORT_CONTENT_TYPE = 'text/html';

export type AcrobatRuleStatus =
  | 'Passed'
  | 'Failed'
  | 'Needs manual check'
  | 'Skipped'
  | 'Passed manually'
  | 'Failed manually';

export interface AcrobatRuleResult {
  category: string;
  rule: string;
  /** Link fragment from the rule's help URL, e.g. "TabOrder"; null if absent. */
  ruleId: string | null;
  status: AcrobatRuleStatus;
  description: string;
}

export interface AcrobatReportCounts {
  passed: number;
  failed: number;
  needsManualCheck: number;
  skipped: number;
  passedManually: number;
  failedManually: number;
}

/** What the operator enters when the parser can't: the four summary counts, plus the manual ones if shown. */
export type OperatorAcrobatCounts = Pick<AcrobatReportCounts, 'passed' | 'failed' | 'needsManualCheck' | 'skipped'>
  & Partial<Pick<AcrobatReportCounts, 'passedManually' | 'failedManually'>>;

export interface AcrobatReportParseResult {
  trusted: boolean;
  counts: AcrobatReportCounts | null;
  failedRules: AcrobatRuleResult[];
  rules: AcrobatRuleResult[];
  warnings: string[];
}

export interface JobExternalAcrobatReport {
  id: string;
  jobId: string;
  originalFileName: string;
  size: number;
  passed: number | null;
  failed: number | null;
  needsManualCheck: number | null;
  skipped: number | null;
  passedManually: number | null;
  failedManually: number | null;
  /** 'parsed' = read from the report; 'operator' = entered by hand. */
  countsSource: 'parsed' | 'operator';
  failedRules: AcrobatRuleResult[] | null;
  parseWarnings: string[] | null;
  /**
   * Hash of the remediated PDF this report was uploaded against; null when
   * no remediated file existed yet (certification refuses such a report).
   */
  remediatedSha256: string | null;
  /**
   * Hash of the job's remediated PDF as it is now, to tell a report made
   * against an earlier version. Added by the F3 backend change; absent
   * (undefined) until then, and null when the job has no remediated PDF.
   */
  currentRemediatedSha256?: string | null;
  uploadedById: string;
  createdAt: string;
  updatedAt: string;
  /** Presigned GET, fresh on every fetch. */
  downloadUrl: string;
}

export interface ConfirmAcrobatReportResult {
  report: JobExternalAcrobatReport;
  parse: AcrobatReportParseResult;
}

const base = (jobId: string) => `/pdf/${encodeURIComponent(jobId)}/acrobat-report`;

export async function getAcrobatReportUploadUrl(
  jobId: string,
  filename: string,
): Promise<{ uploadUrl: string; expiresIn: number; contentType: string; uploadId: string }> {
  const response = await api.post(`${base(jobId)}/upload-url`, { filename });
  return response.data.data;
}

/** Presigns and PUTs the report to its staging key; returns the uploadId to confirm. */
export async function uploadAcrobatReportFile(jobId: string, file: File): Promise<{ uploadId: string }> {
  const { uploadUrl, uploadId, contentType } = await getAcrobatReportUploadUrl(jobId, file.name);
  const s3Res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType || ACROBAT_REPORT_CONTENT_TYPE },
    body: file,
  });
  if (!s3Res.ok) throw new Error(`S3 upload failed: ${s3Res.status}`);
  return { uploadId };
}

export async function confirmAcrobatReportUpload(
  jobId: string,
  data: { uploadId: string; originalFileName: string; operatorCounts?: OperatorAcrobatCounts },
): Promise<ConfirmAcrobatReportResult> {
  const response = await api.post(`${base(jobId)}/confirm`, data);
  return response.data.data;
}

/** Null when no report is attached (not an error). */
export async function getAcrobatReport(jobId: string): Promise<JobExternalAcrobatReport | null> {
  const response = await api.get(`${base(jobId)}`);
  return response.data.data ?? null;
}

export async function deleteAcrobatReport(jobId: string): Promise<void> {
  await api.delete(`${base(jobId)}`);
}

/**
 * The 422 confirm answers when the report couldn't be read unambiguously:
 * returns the backend's best-effort parse (to pre-fill the counts form), or
 * null for any other error.
 */
export function countsRequiredParse(err: unknown): AcrobatReportParseResult | null {
  if (!isAxiosError(err)) return null;
  const body = err.response?.data as { error?: { code?: string; details?: { parse?: AcrobatReportParseResult } } } | undefined;
  if (err.response?.status !== 422 || body?.error?.code !== 'ACROBAT_REPORT_COUNTS_REQUIRED') return null;
  return body.error.details?.parse ?? { trusted: false, counts: null, failedRules: [], rules: [], warnings: [] };
}

export const acrobatReportService = {
  getAcrobatReportUploadUrl,
  uploadAcrobatReportFile,
  confirmAcrobatReportUpload,
  getAcrobatReport,
  deleteAcrobatReport,
};
