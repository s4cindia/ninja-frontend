/**
 * PAC Report API Service
 *
 * Fetches the Matterhorn Protocol 1.1 compliance report for a completed
 * PDF audit job.
 */

import { api } from './api';
import type { PacCategoryCount } from '../types/pacCategories';

// ─── Types (mirrors backend PacReport interfaces) ─────────────────────────────

export type PacConditionStatus =
  | 'PASS'
  | 'FAIL'
  | 'UNTESTED'
  | 'HUMAN_REQUIRED'
  | 'NOT_APPLICABLE';

export type PacCheckpointStatus = 'PASS' | 'FAIL' | 'UNTESTED' | 'HUMAN_REQUIRED';

export interface PacConditionResult {
  id: string;
  description: string;
  how: 'M' | 'H' | '--';
  status: PacConditionStatus;
  issueIds?: string[];
  source?: 'ninja' | 'verapdf' | 'pdfa11y';
}

export interface PacCheckpointResult {
  id: string;
  title: string;
  status: PacCheckpointStatus;
  conditions: PacConditionResult[];
}

export interface PacReportSummary {
  total: number;
  pass: number;
  fail: number;
  untested: number;
  humanRequired: number;
  notApplicable: number;
}

export interface PacReport {
  jobId: string;
  fileName: string;
  generatedAt: string;
  ninjaVersion: string;
  isTagged: boolean;
  summary: PacReportSummary;
  checkpoints: PacCheckpointResult[];
}

// ─── axes4 PAC Cloud live check (mirrors backend Axes4 types) ─────────────────
//
// Separate from the Ninja report above: this runs the job's current document
// through axes4's real, paid cloud checker instead of Ninja's own free,
// instant, simulated one. checkId is axes4's own raw string — NOT yet mapped
// to a Matterhorn checkpoint/condition id (that mapping is deferred backend
// work), so these render as their own flat list, not slotted into the
// 31-checkpoint grid above.

export interface Axes4Failure {
  checkId: string;
  description: string;
  /** Absent for document-level checks (not tied to a specific page). */
  pageNumber?: number;
  rectangle?: { top: number; bottom: number; left: number; right: number };
  count: number;
}

export interface Axes4LiveResult {
  ran: boolean;
  /** Only present when ran is true. */
  uaIndex?: number;
  failures: Axes4Failure[];
  /** false in any environment without real axes4 credentials — ran is also false in that case. */
  configured: boolean;
  source: 'remediated' | 'original' | null;
}

export interface Axes4QuotaStatus {
  configured: boolean;
  pagesUsedThisPeriod: number;
  pagesLimitThisPeriod: number;
  /** null (with both counts 0) when configured is false. */
  periodResetAt: string | null;
}

// ─── External PAC report upload (job-native) ──────────────────────────────────
//
// Job-native counterpart to comparisonStudy.service.ts's own
// ExternalPacReport upload flow (same shape, keyed on jobId instead of
// trialId) — lets an operator upload a real, external PAC-tool report
// against a regular PDF Accessibility job that has no linked Comparison
// Study trial. Defined here (not reused from comparisonStudy.types.ts)
// since that type's `trialId` field doesn't translate directly.

export interface JobExternalPacReport {
  id: string;
  jobId: string;
  s3Key: string;
  originalFileName: string;
  mimeType: string;
  size: number;
  pass: number | null;
  fail: number | null;
  untested: number | null;
  humanRequired: number | null;
  notApplicable: number | null;
  /**
   * PAC 2026's 11-category Passed/Warned/Failed breakdown, read by the
   * backend from the uploaded PDF/UA report. Null when the counts could not
   * be read (see countsStatus) and on reports uploaded before they were read.
   */
  categories?: PacCategoryCount[] | null;
  /** WARNED total, when the counts were read from the file. */
  warned?: number | null;
  /**
   * 'parsed': counts read from the file. 'unreadable': they could not be
   * (counts are null; show "Couldn't read counts", never zeros). Null or
   * absent: uploaded before reports were read, when blank hand-entered
   * cells were saved as 0, so its counts are not trusted either.
   */
  countsStatus?: PacCountsStatus | null;
  /** Why the counts could not be read (see PAC_UNREADABLE_TEXT). */
  countsError?: string | null;
  /** The report's "Standard" field, e.g. "PDF/UA-1". */
  reportStandard?: string | null;
  /**
   * Hash of the remediated PDF this report was uploaded against; null when
   * no remediated file existed yet (certification refuses such a report).
   */
  remediatedSha256?: string | null;
  uploadedById: string;
  createdAt: string;
  /** Presigned GET, generated fresh on every fetch of this report — link to it directly, no extra request needed. */
  downloadUrl: string;
}

export type PacCountsStatus = 'parsed' | 'unreadable';

/** Operator-facing text for each reason the backend could not read a report's counts. */
export const PAC_UNREADABLE_TEXT: Record<string, string> = {
  'not-a-pdf': 'The file is not a PDF. Upload the PDF report PAC exports.',
  'too-large': 'The file is far larger than a PAC report, so it was not read.',
  'pdf-error': 'The file could not be opened as a PDF.',
  'unknown-standard': 'The report does not say which standard it checked (PDF/UA or WCAG).',
  'no-counts-table': 'No PASSED / WARNED / FAILED table was found.',
  'row-values': 'A row of the counts table does not have one value per column.',
  'unknown-row': 'The counts table has a row this report type does not have.',
  'repeated-row': 'The counts table lists a row twice.',
  'missing-rows': 'The counts table is missing rows this report type always has.',
};

/** How a report's counts can be shown: read from the file, or why not. */
export function pacCountsState(report: { countsStatus?: PacCountsStatus | null; countsError?: string | null }):
  | { readable: true }
  | { readable: false; message: string } {
  if (report.countsStatus === 'parsed') return { readable: true };
  if (report.countsStatus === 'unreadable') {
    const why = (report.countsError && PAC_UNREADABLE_TEXT[report.countsError]) || 'The report is not in the layout PAC 2026 exports.';
    return { readable: false, message: `Couldn't read counts from this report. ${why}` };
  }
  return { readable: false, message: "Couldn't read counts: this report was uploaded before counts were read from the file. A certification already issued on it stays valid; to certify again, upload the report again." };
}

/** PAC's WCAG report: optional, shown next to the PDF/UA report, never certification evidence. */
export interface PacWcagGuidelineCount {
  id: string;
  passed: number;
  warned: number;
  failed: number;
}

export interface JobExternalPacWcagReport {
  id: string;
  jobId: string;
  originalFileName: string;
  mimeType: string;
  size: number;
  guidelines: PacWcagGuidelineCount[] | null;
  pass: number | null;
  warned: number | null;
  fail: number | null;
  countsStatus: PacCountsStatus;
  countsError: string | null;
  reportStandard: string | null;
  createdAt: string;
  downloadUrl: string;
}

/** Counts are read from the file by the backend; nothing needs to be sent. Kept for older callers. */
export interface JobExternalPacReportSummary {
  pass?: number;
  fail?: number;
  untested?: number;
  humanRequired?: number;
  notApplicable?: number;
  /** New PAC-shaped category breakdown (R02-F04); pass/fail above are still
   * sent too, computed from these categories, for a backend that doesn't
   * store categories yet. */
  categories?: PacCategoryCount[];
}

export async function getJobExternalPacReportUploadUrl(
  jobId: string,
  filename: string,
  contentType: string,
): Promise<{ uploadUrl: string; expiresIn: number; uploadId?: string }> {
  const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/pac-report/external/upload-url`, { filename, contentType });
  return response.data.data;
}

export async function confirmJobExternalPacReportUpload(
  jobId: string,
  data: {
    /**
     * From the upload-url response: tells the backend which staged upload to
     * confirm (it copies that exact upload to an immutable key). Optional only
     * so this client keeps working against a backend that doesn't issue one yet.
     */
    uploadId?: string;
    originalFileName: string;
    mimeType: string;
    /** Ignored by the backend: counts are read from the uploaded file. */
    summary?: JobExternalPacReportSummary;
  },
): Promise<JobExternalPacReport> {
  const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/pac-report/external/confirm`, data);
  return response.data.data;
}

// data.data is null when nothing has been uploaded yet — a valid "no report
// attached" state, not an error, so callers shouldn't treat a null
// resolution as a failure (matches getExternalPacReport's own convention).
export async function getJobExternalPacReport(jobId: string): Promise<JobExternalPacReport | null> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/pac-report/external`);
  return response.data.data;
}

export async function deleteJobExternalPacReport(jobId: string): Promise<void> {
  await api.delete(`/pdf/${encodeURIComponent(jobId)}/pac-report/external`);
}

/**
 * Uploads the file half of the flow — presign, then PUT straight to S3
 * (same WAF-bypass reasoning as comparisonStudy.service.ts's
 * uploadExternalPacReportFile). Caller still has to call
 * confirmJobExternalPacReportUpload afterward with the summary counts.
 */
/** PUTs the file to its presigned staging URL; returns the uploadId to pass to confirm. */
export async function uploadJobExternalPacReportFile(jobId: string, file: File): Promise<{ uploadId?: string }> {
  const { uploadUrl, uploadId } = await getJobExternalPacReportUploadUrl(jobId, file.name, file.type || 'application/pdf');
  const s3Res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/pdf' },
    body: file,
  });
  if (!s3Res.ok) {
    throw new Error(`S3 upload failed: ${s3Res.status}`);
  }
  return { uploadId };
}

// ─── PAC WCAG report (optional second upload) ─────────────────────────────────

export async function uploadJobPacWcagReportFile(jobId: string, file: File): Promise<{ uploadId: string }> {
  const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/pac-report/external-wcag/upload-url`, {
    filename: file.name,
    contentType: file.type || 'application/pdf',
  });
  const { uploadUrl, uploadId } = response.data.data as { uploadUrl: string; uploadId: string };
  const s3Res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/pdf' }, body: file });
  if (!s3Res.ok) {
    throw new Error(`S3 upload failed: ${s3Res.status}`);
  }
  return { uploadId };
}

export async function confirmJobPacWcagReportUpload(
  jobId: string,
  data: { uploadId: string; originalFileName: string; mimeType: string },
): Promise<JobExternalPacWcagReport> {
  const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/pac-report/external-wcag/confirm`, data);
  return response.data.data;
}

/** Null when none has been uploaded. */
export async function getJobPacWcagReport(jobId: string): Promise<JobExternalPacWcagReport | null> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/pac-report/external-wcag`);
  return response.data.data;
}

export async function deleteJobPacWcagReport(jobId: string): Promise<void> {
  await api.delete(`/pdf/${encodeURIComponent(jobId)}/pac-report/external-wcag`);
}

// ─── API calls ────────────────────────────────────────────────────────────────

export async function getPacReport(jobId: string): Promise<PacReport> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/pac-report`);
  return response.data.data;
}

/**
 * Bills real money per page against axes4's real quota — must only ever be
 * called from an explicit operator click, never automatically.
 */
export async function runLivePacCheck(jobId: string): Promise<Axes4LiveResult> {
  const response = await api.post(`/pdf/${encodeURIComponent(jobId)}/pac-report/live`);
  return response.data.data;
}

export async function getAxes4QuotaStatus(): Promise<Axes4QuotaStatus> {
  const response = await api.get('/pdf/axes4/quota');
  return response.data.data;
}
