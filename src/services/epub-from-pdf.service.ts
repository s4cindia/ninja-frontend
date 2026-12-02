/**
 * Accessible EPUB from a certified PDF: generation and Team Leader release
 * (ninja-backend B4 + B5).
 *
 * Generation: the EPUB builds on its own once the PDF is certified (or the
 * EPUB is switched on for a certified job); POST is retry/regenerate. Until
 * the converter ships, the gate reports CONVERTER_NOT_AVAILABLE and POST
 * answers 501.
 *
 * Release: the owner's Team Leader or an admin (never the PDF's certifier)
 * signs the EPUB off before delivery, with a four-item checklist. A release
 * stops counting when its certification is no longer active or the ISBN
 * changes. Every release and withdrawal is kept in `history`.
 */

import { isAxiosError } from 'axios';
import { api } from './api';

export interface EpubBlocker {
  code: string;
  message: string;
}

export interface EpubGenerationState {
  requested: boolean;
  certificationId: string | null;
  converterAvailable: boolean;
  canGenerate: boolean;
  blockers: EpubBlocker[];
}

export interface EpubReleaseChecklist {
  aceReportReviewed: boolean;
  epubSpotChecked: boolean;
  accessibilityMetadataChecked: boolean;
  isbnIsEpubEdition: boolean;
}

export interface EpubReleaseEvent {
  type: 'released' | 'withdrawn';
  userId: string;
  at: string;
  certificationId: string | null;
  isbn: string | null;
  checklist: (EpubReleaseChecklist & { notes?: string | null }) | null;
  reason: string | null;
  /** The released EPUB file (claim stamped in) and its sha256; releases only (ninja-backend #945). */
  releasedFileId?: string | null;
  releasedSha256?: string | null;
}

export interface EpubReleaseState {
  /** Tenant setting: release needed before delivery. */
  required: boolean;
  release: {
    releasedById: string;
    releasedAt: string;
    certificationId: string | null;
    isbn: string | null;
    checklist: (EpubReleaseChecklist & { notes?: string | null }) | null;
    /** The released EPUB file, with its conformance claim stamped in, and its sha256 (ninja-backend #945). */
    fileId?: string | null;
    sha256?: string | null;
  } | null;
  /** A release exists and still counts. */
  released: boolean;
  /** Why a recorded release no longer counts. */
  invalidReason: string | null;
  viewerCanRelease: boolean;
  /** What stops this viewer from releasing. */
  blockers: EpubBlocker[];
  /** A release is recorded and this viewer may withdraw it (owner, admin or the owner's Team Leader). */
  viewerCanWithdraw: boolean;
  /** Every release and withdrawal, newest first. */
  history: EpubReleaseEvent[];
}

const base = (jobId: string) => `/pdf/${encodeURIComponent(jobId)}`;

export async function getEpubGeneration(jobId: string): Promise<EpubGenerationState> {
  const response = await api.get(`${base(jobId)}/epub-generation`);
  return response.data.data;
}

export async function generateEpub(jobId: string): Promise<void> {
  await api.post(`${base(jobId)}/epub-generation`);
}

export async function getEpubRelease(jobId: string): Promise<EpubReleaseState> {
  const response = await api.get(`${base(jobId)}/epub-release`);
  return response.data.data;
}

export async function releaseEpub(
  jobId: string,
  body: { checklist: { [K in keyof EpubReleaseChecklist]: true }; notes?: string },
): Promise<EpubReleaseState> {
  const response = await api.post(`${base(jobId)}/epub-release`, body);
  return response.data.data;
}

export async function withdrawEpubRelease(jobId: string, reason: string): Promise<void> {
  await api.post(`${base(jobId)}/epub-release/withdraw`, { reason });
}

/**
 * The blockers / problems of a 422 from either endpoint
 * (EPUB_GENERATION_BLOCKED details.blockers, EPUB_RELEASE_BLOCKED
 * details.problems), or null for any other error.
 */
export function epubBlockedReasons(err: unknown): EpubBlocker[] | null {
  if (!isAxiosError(err) || err.response?.status !== 422) return null;
  const body = err.response.data as { error?: { code?: string; details?: { blockers?: EpubBlocker[]; problems?: EpubBlocker[] } } } | undefined;
  const code = body?.error?.code;
  if (code === 'EPUB_GENERATION_BLOCKED') return body?.error?.details?.blockers ?? [];
  if (code === 'EPUB_RELEASE_BLOCKED') return body?.error?.details?.problems ?? [];
  return null;
}

export const epubFromPdfService = {
  getEpubGeneration,
  generateEpub,
  getEpubRelease,
  releaseEpub,
  withdrawEpubRelease,
};

/** A short-lived download URL for the released EPUB file. */
export async function getReleasedEpubDownloadUrl(fileId: string): Promise<string> {
  const response = await api.get(`/uploads/${encodeURIComponent(fileId)}/download`);
  return response.data.data.downloadUrl as string;
}
