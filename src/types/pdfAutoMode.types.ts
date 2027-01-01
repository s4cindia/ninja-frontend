/**
 * Comparison Study "Auto Mode" — job-scoped types
 *
 * Auto mode has the backend loop on its own (analyze -> auto-approve ->
 * apply -> re-audit, repeating) until convergence or a limit is hit. These
 * mirror the ComparisonTrial fields of the same name (see
 * comparisonStudy.types.ts) but as returned by the job-scoped
 * GET /pdf/:jobId/auto-mode/status endpoint.
 */

import type { AutoColorContrastMode, AutoModeStatus, AutoModeStopReason } from './comparisonStudy.types';

/**
 * Only PdfAutoRemediationRun (the job-native path) has this column —
 * ComparisonTrial doesn't, so a trial-linked job always reports null here
 * (inherits the tenant/default altTextMode). See the backend schema's own
 * doc comment on PdfAutoRemediationRun.autoAltTextMode.
 */
export type AutoAltTextMode = 'apply-to-pdf' | 'guidance-only' | null;

/** Same shape as AutoColorContrastMode -- link text and bookmark modes are
 * resolved the same "null means inherit" way (see resolveLinkTextMode/
 * resolveBookmarkMode on the backend). */
export type AutoLinkTextMode = AutoColorContrastMode;
export type AutoBookmarkMode = AutoColorContrastMode;

export interface AutoModeStatusResponse {
  mode: 'manual' | 'auto';
  autoStatus: AutoModeStatus;
  autoStopReason: AutoModeStopReason;
  autoRoundsCompleted: number;
  autoMaxRounds: number;
  autoCostSpentUsd: number;
  autoCostLimitUsd: number;
  autoColorContrastMode: AutoColorContrastMode;
  autoAltTextMode: AutoAltTextMode;
  autoLinkTextMode: AutoLinkTextMode;
  autoBookmarkMode: AutoBookmarkMode;
  /** One-time escalation (ninja-backend#827/#829) already fired for this
   * run -- color contrast/link text/bookmarks got forced to apply-to-pdf
   * after a stall, so the modes above no longer reflect what was configured
   * going in. */
  autoStallEscalated: boolean;
  /**
   * The resolved (job-override ?? tenant-default) value actually governing
   * this job right now, independent of whether a run exists yet -- lets the
   * UI show "Full Auto Mode: On" / "Auto-escalate on stall: On" for the
   * whole lifetime of the job (pending, running, and stopped), not just the
   * brief pre-start window pendingFullAutoMode covers. Real incident
   * (2026-11-16): with neither visible anywhere, a stale page view of an
   * old job's results looked identical to a fresh run, and a real stall
   * with no escalation looked like a bug because there was no way to
   * confirm escalation was even turned on for that run.
   */
  fullAutoModeEffective: boolean;
  autoEscalateOnStallEffective: boolean;
  /**
   * When the CURRENT run started (ninja-backend#671) — null if no run has
   * ever started, or once a run has stopped. Anchors a live elapsed-time
   * ticker while autoStatus === 'running'; not meant to span multiple
   * rounds' own individual timings, just "how long has this run been going".
   */
  autoStartedAt?: string | null;
  /**
   * True while no run has started yet (autoStatus still null) but Full Auto
   * Mode (ninja-backend#823/#825) resolves to on for this job -- i.e. the
   * backend's own server-side trigger is expected to start a run on its own
   * once the initial audit + AI analysis complete, with no operator click.
   * Omitted (not false) once a run has actually started or stopped. See
   * useAutoModeStatus's own doc comment for why the frontend needs this.
   */
  pendingFullAutoMode?: boolean;
  /**
   * Set only while autoStopReason is 'interrupted' (ninja-backend#962/#963):
   * when a server restart stopped the run, and at which step (e.g.
   * 'before_round', 'ai_analysis', 'apply_fixes', 'after_save', 'reaudit').
   * The backend resumes the run on its own about 2 minutes after
   * autoInterruptedAt, after which autoStatus is 'running' again. Optional so
   * an older backend still type-checks.
   */
  autoInterruptedAt?: string | null;
  autoInterruptedStage?: string | null;
}

/**
 * One per-job boolean override as reported by GET/PATCH /pdf/:jobId/settings
 * (ninja-backend#826) -- `override` is this job's own raw column value
 * (null means "inherit the tenant default", distinct from an explicit
 * true/false), `tenantDefault` is the current tenant-wide setting it falls
 * back to, and `effective` is the already-resolved value actually in play
 * for this job (what the backend's own resolveFullAutoMode/
 * resolveEscalateOnStall would compute). Shown together so the UI can
 * render "On (tenant default)" vs. "On (this job's own override)" without
 * having to resolve it client-side itself.
 */
export interface JobSettingOverride {
  override: boolean | null;
  tenantDefault: boolean;
  effective: boolean;
}

/** Same four values as ninja-backend's AltTextAutoApplyThreshold / the tenant-wide
 * aiRemediation.altTextAutoApplyThreshold setting (TenantWorkflowSettings.tsx). */
export type AltTextAutoApplyThreshold = 'OFF' | 'HIGH' | 'HIGH_MEDIUM' | 'NEVER';

/** Same override/tenantDefault/effective shape as JobSettingOverride, for the
 * four-option enum instead of a boolean -- the GET/PATCH /pdf/:jobId/settings
 * contract. override is null when this job inherits the tenant default; OFF is an
 * explicit override, never folded into "inherit". */
export interface AltTextThresholdOverride {
  override: AltTextAutoApplyThreshold | null;
  tenantDefault: AltTextAutoApplyThreshold;
  effective: AltTextAutoApplyThreshold;
}

/**
 * Added to the PATCH /pdf/:jobId/settings response only when
 * altTextAutoApplyThreshold actually changes -- how many already-held AI alt
 * drafts were released for auto-apply, how many newly fall below the new
 * threshold and were held, and how many were already applied before the
 * change (informational, not reversed). When deferred is true, the job is
 * currently running Auto Mode and this reconciliation is queued for its next
 * round rather than applied immediately -- show that to the user instead of
 * implying it already happened.
 */
export interface AltTextReconcileSummary {
  held: number;
  released: number;
  appliedBefore: number;
  deferred: boolean;
}

/**
 * GET/PATCH /pdf/:jobId/settings response (ninja-backend#826) -- the
 * visible, editable-any-time home for both Full Auto Mode's and
 * Auto-escalate-on-stall's per-job overrides. Previously fullAutoMode was
 * set-and-forget at upload time with no way to see or change it afterward;
 * this is what JobSettingsMenu reads/writes instead.
 */
export interface JobSettingsResponse {
  fullAutoMode: JobSettingOverride;
  autoEscalateOnStall: JobSettingOverride;
  /**
   * Full QC (page-by-page structure-tag review) -- read-only here, unlike
   * the two above: set only at upload time, with no PATCH support (see the
   * Full QC design decision, 2026-11-16). Gates visibility of the "Review
   * structure tags" mode on PdfAuditResultsPage.
   */
  fullQC: JobSettingOverride;
  /**
   * "Also produce accessible EPUB" (EPUB-from-certified-PDF, ninja-backend
   * #904). Editable any time after upload via PATCH /settings/epub, which a
   * Team Leader can also use. Optional so an older backend still type-checks.
   */
  produceAccessibleEpub?: JobSettingOverride;
  /** Publisher-supplied EPUB ISBN-13, stored as 13 bare digits; null when not set. */
  epubIsbn?: string | null;
  /**
   * Per-job alt-text auto-apply threshold override (ninja-backend M4
   * #1182). Optional so a backend without this deployed yet still type-checks.
   */
  altTextAutoApplyThreshold?: AltTextThresholdOverride;
  /** Only present on a PATCH response that actually changed altTextAutoApplyThreshold. */
  altTextReconcile?: AltTextReconcileSummary;
}

/**
 * PATCH body for /pdf/:jobId/settings/epub. Omitted fields are untouched;
 * produceAccessibleEpub null = back to the tenant default; epubIsbn null or
 * "" clears it. The backend validates the ISBN (400 INVALID_EPUB_ISBN).
 */
export interface UpdateJobEpubSettingsBody {
  produceAccessibleEpub?: boolean | null;
  epubIsbn?: string | null;
  /**
   * The print edition's ISBN-13 (Phase 2): what the EPUB's page numbers come
   * from. null or "" clears it (back to the linked Product's ISBN, if any).
   * 400 INVALID_PRINT_ISBN / PRINT_ISBN_IS_EPUB_ISBN.
   */
  printIsbn?: string | null;
}

/** PATCH /pdf/:jobId/settings/epub response: the EPUB fields. */
export interface JobEpubSettingsResponse {
  produceAccessibleEpub: JobSettingOverride;
  epubIsbn: string | null;
  printIsbn?: { override: string | null; effective: { isbn: string | null; source: 'job' | 'product' | null } };
}

/**
 * PATCH body for /pdf/:jobId/settings. Omitting a field leaves it
 * untouched; an explicit `null` resets it to "inherit the tenant default",
 * distinct from omitting it -- mirrors updateJobSettingsSchema on the
 * backend exactly.
 */
export interface UpdateJobSettingsBody {
  fullAutoMode?: boolean | null;
  autoEscalateOnStall?: boolean | null;
  /** null clears the override (back to the tenant default). A bad value gets
   * 400 INVALID_ALT_TEXT_AUTO_APPLY_THRESHOLD -- the backend's schema is strict. */
  altTextAutoApplyThreshold?: AltTextAutoApplyThreshold | null;
}

/**
 * Suggested autoCostLimitUsd, derived from real historical spend on
 * similarly-sized documents instead of a flat hardcoded default (see
 * ninja-backend's auto-mode-budget-estimate.service.ts). `confidence: 'low'`
 * means the sample was too thin to trust -- estimatedCostUsd is the same
 * flat $2.00 default in that case, not a guess.
 */
export interface BudgetEstimate {
  estimatedCostUsd: number;
  confidence: 'low' | 'medium' | 'high';
  sampleSize: number;
  /** This job's own issuesFound when job-specific; null for the batch/tenant-wide case. */
  basedOnIssueCount: number | null;
}
