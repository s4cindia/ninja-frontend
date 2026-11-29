/**
 * PDF certification (EPUB-from-certified-PDF, ninja-backend B3a + F3): the
 * operator's sign-off that this exact remediated PDF passed Acrobat Pro and
 * PAC, with every remaining failure waived with a reason. An accessible EPUB
 * can only be generated from a certified PDF.
 *
 * The backend checks every rule and reports all unmet ones together as
 * 422 CERTIFICATION_BLOCKED { problems }. A certification is tied to the
 * PDF's bytes and to the exact evidence: a changed PDF or a replaced or
 * removed report revokes it automatically.
 */

import { isAxiosError } from 'axios';
import { api } from './api';

export interface CertificationAttestations {
  allAcrobatChecksRun: boolean;
  altTextReviewedEveryFigure: boolean;
  readingOrderSpotChecked: boolean;
  bookmarksAndTitleChecked: boolean;
}

export interface AcrobatWaiver {
  ruleKey: string;
  ruleId: string | null;
  category: string;
  rule: string;
  reason: string;
  waivedById: string;
  waivedAt: string;
}

/** A waived PAC check. PDF/UA errors must be 0, so these are WCAG-side only. */
export interface PacWaiver {
  check: string;
  count: number;
  reason: string;
  waivedById: string;
  waivedAt: string;
}

export interface JobCertification extends CertificationAttestations {
  id: string;
  jobId: string;
  pdfSha256: string;
  remediatedFileRef: string;
  certifiedById: string;
  certifiedAt: string;
  acrobatNotes: string | null;
  acrobatReportId: string;
  acrobatFailed: number;
  acrobatWaivers: AcrobatWaiver[];
  pacReportId: string;
  pacFail: number;
  pacPdfUaErrorsAttested: number;
  pacWaivers: PacWaiver[];
  revokedAt: string | null;
  revokedById: string | null;
  /** 'manual: <text>' | 'pdf-changed' | 'acrobat-report-replaced' | 'acrobat-report-deleted' | 'pac-report-replaced' | 'pac-report-deleted' */
  revokedReason: string | null;
}

export interface CertificationState {
  /** The active, still-valid certification, or null. */
  active: JobCertification | null;
  /** Every certification, newest first, including revoked ones. */
  history: JobCertification[];
  /** The job's remediated PDF as it is now; null when there is none. */
  currentRemediatedSha256: string | null;
  /** Owner, ADMIN or the owner's Team Leader: may certify, revoke and manage the evidence. */
  viewerCanAct: boolean;
}

export interface CertifyJobBody {
  attestations: { [K in keyof CertificationAttestations]: true };
  acrobatNotes?: string;
  acrobatWaivers: { ruleKey: string; reason: string }[];
  pacPdfUaErrors: number;
  /** One per failed PAC check (WCAG side): its name as shown in PAC, its occurrence count, a reason. */
  pacWaivers: { check: string; count: number; reason: string }[];
}

export interface CertificationProblem {
  code: string;
  message: string;
}

const base = (jobId: string) => `/pdf/${encodeURIComponent(jobId)}/certification`;

export async function getCertification(jobId: string): Promise<CertificationState> {
  const response = await api.get(base(jobId));
  return response.data.data;
}

export async function certifyJob(jobId: string, body: CertifyJobBody): Promise<JobCertification> {
  const response = await api.post(base(jobId), body);
  return response.data.data;
}

export async function revokeCertification(jobId: string, reason: string): Promise<void> {
  await api.post(`${base(jobId)}/revoke`, { reason });
}

/** The unmet rules from a 422 CERTIFICATION_BLOCKED, or null for any other error. */
export function certificationBlockedProblems(err: unknown): CertificationProblem[] | null {
  if (!isAxiosError(err)) return null;
  const body = err.response?.data as { error?: { code?: string; details?: { problems?: CertificationProblem[] } } } | undefined;
  if (err.response?.status !== 422 || body?.error?.code !== 'CERTIFICATION_BLOCKED') return null;
  return body.error.details?.problems ?? [];
}

/** Stable key for an Acrobat rule, as the backend keys waivers: its id, else "category / rule". */
export function acrobatRuleKey(rule: { ruleId: string | null; category: string; rule: string }): string {
  return rule.ruleId ?? `${rule.category} / ${rule.rule}`;
}

const AUTO_REVOKE_REASONS: Record<string, string> = {
  'pdf-changed': 'The remediated PDF changed after certification.',
  'acrobat-report-replaced': 'The Acrobat report was replaced.',
  'acrobat-report-deleted': 'The Acrobat report was removed.',
  'pac-report-replaced': 'The PAC report was replaced.',
  'pac-report-deleted': 'The PAC report was removed.',
};

/** A revokedReason in words. */
export function describeRevokeReason(reason: string | null): string {
  if (!reason) return 'Revoked.';
  if (reason.startsWith('manual:')) return `Revoked by hand: ${reason.slice('manual:'.length).trim()}`;
  return AUTO_REVOKE_REASONS[reason] ?? reason;
}

export const certificationService = {
  getCertification,
  certifyJob,
  revokeCertification,
};
