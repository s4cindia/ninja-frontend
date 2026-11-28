/**
 * PDF Auto Mode Service
 *
 * Job-scoped endpoints for "Auto Mode" — the backend loop that runs
 * analyze -> auto-approve -> apply -> re-audit on its own, for any job the
 * caller owns (originally Comparison-Study-trial-exclusive; the backend now
 * supports a second, trial-free path too — see StartAutoModeOverrides). Not
 * to be confused with usePdfAutoRemediation (an unrelated single-shot
 * auto-fix concept already in pdf-remediation.service.ts).
 */

import { api } from './api';
import type {
  AutoModeStatusResponse, BudgetEstimate, JobEpubSettingsResponse, JobSettingsResponse,
  UpdateJobEpubSettingsBody, UpdateJobSettingsBody,
} from '@/types/pdfAutoMode.types';

/**
 * Per-run overrides for a job with no linked Comparison Study trial — a
 * trial-linked job ignores these and keeps using the trial's own
 * pre-configured autoMaxRounds/autoCostLimitUsd/autoColorContrastMode
 * (set via PATCH .../trials/:id/auto-mode instead).
 */
export interface StartAutoModeOverrides {
  autoMaxRounds?: number;
  autoCostLimitUsd?: number;
  autoColorContrastMode?: 'guidance-only' | 'disabled' | 'apply-to-pdf';
  /**
   * Per-job override for "this client supplies their own alt text" — unlike
   * autoColorContrastMode, this is only ever sent from the single-job Audit
   * Results page (AutoModeStartControl's showAltTextOption), never from PDF
   * Batch, since PdfBatch has no matching column and would 400 on an
   * unexpected field.
   */
  autoAltTextMode?: 'apply-to-pdf' | 'guidance-only';
  /**
   * Per-job override for bookmark generation/title-regeneration -- same
   * "only ever sent from the single-job Audit Results page" rule as
   * autoAltTextMode above (AutoModeStartControl's showBookmarkOption),
   * never from PDF Batch.
   */
  autoBookmarkMode?: 'guidance-only' | 'disabled' | 'apply-to-pdf';
}

/**
 * 400 if the job has a trial that isn't in auto mode, 409 if already
 * running. `overrides` is ignored server-side for a trial-linked job
 * (it keeps using the trial's own pre-configured settings) — only a job
 * with no trial at all honors them.
 */
export async function startAutoMode(jobId: string, overrides?: StartAutoModeOverrides): Promise<void> {
  await api.post(`/pdf/${encodeURIComponent(jobId)}/auto-mode/start`, overrides);
}

export async function getAutoModeStatus(jobId: string): Promise<AutoModeStatusResponse> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-mode/status`);
  return response.data.data;
}

/** Cooperative — honored after the current round finishes, never mid-round. */
export async function stopAutoMode(jobId: string): Promise<void> {
  await api.post(`/pdf/${encodeURIComponent(jobId)}/auto-mode/stop`);
}

/** Requires this job's own audit to already be complete -- see BudgetEstimate's own doc comment. */
export async function getBudgetEstimate(jobId: string): Promise<BudgetEstimate> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/auto-mode/budget-estimate`);
  return response.data.data;
}

/**
 * GET /pdf/:jobId/settings (ninja-backend#826) -- this job's own
 * fullAutoMode/autoEscalateOnStall overrides, each with its tenant default
 * and already-resolved effective value. Visible/editable any time, not
 * just at upload.
 */
export async function getJobSettings(jobId: string): Promise<JobSettingsResponse> {
  const response = await api.get(`/pdf/${encodeURIComponent(jobId)}/settings`);
  return response.data.data;
}

/**
 * PATCH /pdf/:jobId/settings -- omitting a field leaves it untouched;
 * an explicit `null` resets it to "inherit the tenant default".
 */
export async function updateJobSettings(jobId: string, updates: UpdateJobSettingsBody): Promise<JobSettingsResponse> {
  const response = await api.patch(`/pdf/${encodeURIComponent(jobId)}/settings`, updates);
  return response.data.data;
}

/**
 * PATCH /pdf/:jobId/settings/epub -- the "Also produce accessible EPUB"
 * flag and/or the EPUB ISBN. Separate from updateJobSettings because the
 * job owner's Team Leader may use it too.
 */
export async function updateJobEpubSettings(jobId: string, updates: UpdateJobEpubSettingsBody): Promise<JobEpubSettingsResponse> {
  const response = await api.patch(`/pdf/${encodeURIComponent(jobId)}/settings/epub`, updates);
  return response.data.data;
}

export const pdfAutoModeService = {
  startAutoMode,
  getAutoModeStatus,
  stopAutoMode,
  getBudgetEstimate,
  getJobSettings,
  updateJobSettings,
  updateJobEpubSettings,
};
