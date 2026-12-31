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

// ─── Publication settings and builds (Phase 2, ninja-backend PRs E-G, #1044) ──

export interface EpubConfirmation { byId: string; at: string }

/** GET /pdf/:jobId/epub-metadata */
export interface EpubMetadataState {
  creators: { value: string[]; source: 'job' | 'pdf-xmp' | 'none'; prefill: string[] };
  publisher: { value: string | null; source: 'job' | 'tenant' | 'none'; tenantDefault: string | null };
  /** Creators and publisher, confirmed together. */
  publicationConfirmed: EpubConfirmation | null;
  /** schema.org accessibilityHazard values; value null = not stated yet. */
  hazards: { value: string[] | null; confirmed: EpubConfirmation | null; allowed: string[] };
  /** override null = the generated text is used; generated null = no build has recorded it. */
  summary: { override: string | null; generated: string | null };
  cover: {
    source: 'upload' | 'pdf-page';
    fileId: string | null;
    confirmed: EpubConfirmation | null;
    latestBuild: { source: 'upload' | 'pdf-page'; fileId: string; sha256: string; mediaType: string; width: number; height: number } | null;
    rebuildRequired: boolean;
    previewUrl: string | null;
  };
  /** The effective print ISBN and where it comes from ('job': set here; 'product': the linked Product's). */
  printIsbn: { isbn: string | null; source: 'job' | 'product' | null };
  viewerCanConfirm: boolean;
  releaseBlockers: EpubBlocker[];
}

/** PUT /pdf/:jobId/epub-metadata body; omitted fields are untouched. */
export interface EpubMetadataUpdate {
  creators?: string[] | null;
  publisher?: string | null;
  hazards?: string[] | null;
  summary?: string | null;
  confirmPublication?: true;
  confirmHazards?: true;
  confirmCover?: true;
}

export interface EpubBuildIssue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  count: number;
  samples: string[];
}

export interface EpubBuildSummary {
  id: string;
  version: number;
  certificationId: string;
  trigger: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | string;
  stage: string | null;
  errorCode: string | null;
  epubSha256: string | null;
  /** The EPUB job (its audit) and file; null when the build didn't get that far. */
  epubJobId: string | null;
  epubFileId: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface EpubBuildFeatures {
  divisions: number;
  sectionsWithRole: number;
  figures: number;
  tables: number;
  pageList: { markers: number };
  index: { locators: number; linked: number };
  notes: { references: number; linked: number; footnotes: number; endnotes: number };
}

/** What the EPUB claims in its package document. */
export interface EpubClaims { accessModes: string[]; accessModeSufficient: string[]; features: string[] }

/** GET /pdf/:jobId/epub-build */
export interface EpubBuildState {
  latest: (EpubBuildSummary & {
    requestedById: string | null;
    errorMessage: string | null;
    issues: EpubBuildIssue[];
    stats: Record<string, unknown> | null;
    features: EpubBuildFeatures | null;
    /** null: a build made before the claims were recorded. */
    claims: EpubClaims | null;
    startedAt: string | null;
  }) | null;
  history: EpubBuildSummary[];
}

export async function getEpubMetadata(jobId: string): Promise<EpubMetadataState> {
  const response = await api.get(`${base(jobId)}/epub-metadata`);
  return response.data.data;
}

export async function updateEpubMetadata(jobId: string, body: EpubMetadataUpdate): Promise<EpubMetadataState> {
  const response = await api.put(`${base(jobId)}/epub-metadata`, body);
  return response.data.data;
}

export async function getEpubBuild(jobId: string): Promise<EpubBuildState> {
  const response = await api.get(`${base(jobId)}/epub-build`);
  return response.data.data;
}

// ─── Cover (Phase 2, ninja-backend PR G) ──────────────────────────────────

/** What a cover change means for the EPUB (a change reaches it only with a rebuild). */
export interface EpubCoverChange { rebuildRequired: boolean; message: string }

/** Response of the cover confirm and reset calls: the new state plus what changed. */
export type EpubCoverUpdateResult = EpubMetadataState & { coverChange: EpubCoverChange };

export interface EpubCoverUploadUrl {
  uploadUrl: string;
  expiresIn: number;
  contentType: string;
  uploadId: string;
  maxBytes: number;
}

/** Thrown before anything is sent when the file is over the API's size limit. */
export class EpubCoverTooLargeError extends Error {
  constructor(readonly bytes: number, readonly maxBytes: number) {
    super(`The cover is ${(bytes / 1024 / 1024).toFixed(1)} MB; the limit is ${(maxBytes / 1024 / 1024).toFixed(0)} MB.`);
    this.name = 'EpubCoverTooLargeError';
  }
}

export async function getEpubCoverUploadUrl(jobId: string, filename: string): Promise<EpubCoverUploadUrl> {
  const response = await api.post(`${base(jobId)}/epub-cover/upload-url`, { filename });
  return response.data.data;
}

export async function confirmEpubCoverUpload(
  jobId: string,
  data: { uploadId: string; originalFileName: string },
): Promise<EpubCoverUpdateResult> {
  const response = await api.post(`${base(jobId)}/epub-cover/confirm`, data);
  return response.data.data;
}

/** Back to page 1 of the PDF, rendered when the EPUB is built. */
export async function resetEpubCover(jobId: string): Promise<EpubCoverUpdateResult> {
  const response = await api.delete(`${base(jobId)}/epub-cover`);
  return response.data.data;
}

/**
 * Upload a cover: presign, PUT the file to its staging key, then ask the
 * API to validate it (size, dimensions, colour space...) and make it the
 * cover. A refused upload keeps the previous cover; its 422 carries the
 * reason (read it with apiErrorOf).
 */
export async function uploadEpubCover(
  jobId: string,
  file: File,
  onStep?: (step: 'uploading' | 'checking') => void,
): Promise<EpubCoverUpdateResult> {
  const { uploadUrl, uploadId, contentType, maxBytes } = await getEpubCoverUploadUrl(jobId, file.name);
  if (maxBytes && file.size > maxBytes) throw new EpubCoverTooLargeError(file.size, maxBytes);
  onStep?.('uploading');
  const s3Res = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
  if (!s3Res.ok) throw new Error(`The cover could not be uploaded (storage answered ${s3Res.status}). Try again.`);
  onStep?.('checking');
  return confirmEpubCoverUpload(jobId, { uploadId, originalFileName: file.name });
}

/** The API's error code and message, when the response carries one (e.g. 422 HAZARDS_UNKNOWN). */
export function apiErrorOf(err: unknown): { status: number; code: string; message: string } | null {
  if (!isAxiosError(err) || !err.response) return null;
  const body = err.response.data as { error?: { code?: string; message?: string } } | undefined;
  if (!body?.error?.code) return null;
  return { status: err.response.status, code: body.error.code, message: body.error.message ?? '' };
}

export const epubFromPdfService = {
  getEpubGeneration,
  generateEpub,
  getEpubRelease,
  releaseEpub,
  withdrawEpubRelease,
  getEpubMetadata,
  updateEpubMetadata,
  getEpubBuild,
  getEpubCoverUploadUrl,
  confirmEpubCoverUpload,
  resetEpubCover,
  uploadEpubCover,
};

/** A short-lived download URL for the released EPUB file. */
export async function getReleasedEpubDownloadUrl(fileId: string): Promise<string> {
  const response = await api.get(`/uploads/${encodeURIComponent(fileId)}/download`);
  return response.data.data.downloadUrl as string;
}
