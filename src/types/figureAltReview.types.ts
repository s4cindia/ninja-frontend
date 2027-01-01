/**
 * Figure alt-text review -- GET/PUT /pdf/:jobId/figures* (ninja-backend's
 * figure-review.service.ts / pdf-figures.controller.ts). Once Auto Mode
 * applies alt text to a Figure and a re-audit confirms the fix held, its
 * AiAnalysis suggestion row is pruned, so this is the only place left for a
 * certification reviewer to see -- and correct -- an already-applied alt
 * text.
 */

import type { StructureTagBoundingBox } from './pdfStructureTags.types';

export interface FigureAltReviewFlags {
  missing: boolean;
  generic: boolean;
  short: boolean;
  onManualReviewList: boolean;
  /** An alt-text item for this figure waits for a person's decision
   * (ALT-TEXT-REVIEW-PENDING in both alt-text audits). Optional only so an
   * older response without it reads as "nothing pending". */
  reviewPending?: boolean;
}

/** Why an alt-text item was held for a person -- ninja-backend's
 * AltTextReviewCause enum (prisma/schema.prisma). */
export type AltTextReviewCause =
  | 'PARTIAL_REGION'
  | 'PARTIAL_FIGURE'
  | 'TRAIT_UNCHECKED'
  | 'TRAIT_REWRITE'
  | 'DECORATIVE_REDRAFT'
  | 'LONG_DESCRIPTION_CUT'
  | 'LONG_DESCRIPTION_MISSING'
  | 'LONG_DESCRIPTION_FROM_LABELS'
  | 'LABEL_MISMATCH'
  | 'SIBLING_LABEL'
  | 'CREDIT_ONLY'
  | 'PATH_ONLY'
  | 'NESTED_ARTIFACT_DRAWING'
  | 'LOW_CONFIDENCE'
  | 'NEEDS_EXPERT'
  | 'NOT_GROUNDED'
  | 'OVER_LENGTH'
  | 'SAFETY_BLOCKED'
  | 'DRAFT_FAILED'
  | 'LONG_DESCRIPTION_REVIEW'
  | 'OTHER';

/** 'kept'/'dismissed' come from the decision endpoint; 'applied'/'edited'
 * are recorded by the alt editor's save (PUT .../figures/:ref/alt). */
export type FigureReviewDecision = 'kept' | 'applied' | 'edited' | 'dismissed';

/** A figure's alt-text review: why an item was held, and the decision once made. */
export interface FigureReviewState {
  /** The stored id of the review (img_p.. or figure_p..): the decision
   * endpoint's :imageId, which is not the figure's `ref`. */
  imageId: string;
  cause: AltTextReviewCause;
  openedAt: string | null;
  decision: FigureReviewDecision | null;
  decidedAt: string | null;
  /** Display name, resolved server-side. */
  decidedBy: string | null;
  /** decision === null */
  pending: boolean;
}

/** An open review whose figure is no longer in the PDF (re-tagged, merged
 * or removed since the review opened). Only 'dismissed' closes it. */
export interface OrphanedFigureReview extends FigureReviewState {
  /** From the stored id; null when it names no page. */
  pageNumber: number | null;
}

/** The short label the Figures panel shows for each cause. */
export const REVIEW_CAUSE_LABELS: Record<AltTextReviewCause, string> = {
  PARTIAL_REGION: 'Draft came from part of the figure only',
  PARTIAL_FIGURE: 'Figure is split; draft covers one piece',
  TRAIT_UNCHECKED: "Draft states a detail that wasn't checked",
  TRAIT_REWRITE: 'Draft rewrote a detail; check it',
  DECORATIVE_REDRAFT: 'Marked decorative before; redrafted',
  LONG_DESCRIPTION_CUT: 'Long description was cut to fit',
  LONG_DESCRIPTION_MISSING: 'Needs a long description',
  LONG_DESCRIPTION_FROM_LABELS: "Long description built from the figure's labels",
  LABEL_MISMATCH: "Draft doesn't match the figure's own label",
  SIBLING_LABEL: "Draft matches a neighbouring figure's label",
  CREDIT_ONLY: 'Only a credit line was found',
  PATH_ONLY: 'Drawn shapes only, no image',
  NESTED_ARTIFACT_DRAWING: 'Drawing sits inside an artifact',
  LOW_CONFIDENCE: 'Low confidence',
  NEEDS_EXPERT: 'Needs a subject expert',
  NOT_GROUNDED: 'Not grounded in nearby text',
  OVER_LENGTH: 'Too long',
  SAFETY_BLOCKED: 'Blocked by content filter',
  DRAFT_FAILED: 'Draft failed',
  LONG_DESCRIPTION_REVIEW: 'Long description waiting for acceptance',
  OTHER: 'Held for review',
};

/** The cause's label; a value this build doesn't know reads as "Held for review". */
export function reviewCauseLabel(cause: string | null | undefined): string {
  return (cause && Object.prototype.hasOwnProperty.call(REVIEW_CAUSE_LABELS, cause)
    ? REVIEW_CAUSE_LABELS[cause as AltTextReviewCause]
    : REVIEW_CAUSE_LABELS.OTHER);
}

export interface FigureAltReviewItem {
  /** "{objNum}-{gen}" -- stable across any edit that doesn't itself rewrite
   * this exact element; re-resolved fresh server-side on every request. */
  ref: string;
  pageNumber: number;
  bbox: StructureTagBoundingBox;
  /** The stored short alt when there is one, else the PDF's /Alt. null
   * when the element has no /Alt key at all; '' is a deliberate decorative
   * marker (PDF/UA-compliant), not "missing". */
  alt: string | null;
  /**
   * The short alt the operator typed next to a long description (stored in
   * Ninja only: /Alt holds the long text then). null when none is stored.
   */
  shortAlt: string | null;
  /** The AI's drafted short alt for this figure, null when none is stored. */
  draftShortAlt?: string | null;
  /** What the PDF's /Alt actually holds. */
  pdfAlt: string | null;
  longDescription: string | null;
  /** 'edit': from a Figures panel edit; 'ai': the AI's drafted long description. */
  longDescriptionSource: 'edit' | 'ai' | null;
  hasLongDescription: boolean;
  /** /Alt is exactly the long description: a short alt can be added in Ninja only. */
  altIsLongDescription: boolean;
  caption: string | null;
  /** The figure's alt-text review (open or decided); null when none is
   * recorded. Optional only so a response from a backend without it still
   * reads as "no review". */
  review?: FigureReviewState | null;
  /**
   * Why the figure's AI alt draft scored as it did (ninja-backend's
   * confidence score), e.g. "not grounded in nearby text". Null when the
   * draft was not scored or nothing pulled it down; absent on an older
   * backend.
   */
  confidenceReason?: string | null;
  flags: FigureAltReviewFlags;
  lastEditedBy: string | null;
  lastEditedAt: string | null;
}

/** GET /pdf/:jobId/figures -- data. */
export interface FigureListResponse {
  figures: FigureAltReviewItem[];
  orphanedReviews: OrphanedFigureReview[];
}

/** PUT /pdf/:jobId/figure-reviews/:imageId/decision -- database only. */
export interface FigureReviewDecisionRequest {
  /** 'kept' for a figure in the PDF, 'dismissed' for an orphaned review. */
  decision: 'kept' | 'dismissed';
}

export interface FigureReviewDecisionResponse {
  imageId: string;
  decision: 'kept' | 'dismissed';
}

export interface UpdateFigureAltRequest {
  alt: string;
  longDescription?: string;
}

export interface UpdateFigureAltResponse {
  ref: string;
  pageNumber: number;
  /** What was written to /Alt (the long description when one was given). */
  alt: string;
  shortAlt: string;
  longDescription: string | null;
  before: string | null;
  editedAt: string;
}

/** PUT /pdf/:jobId/figures/:ref/short-alt -- stored in Ninja only. */
export interface UpdateFigureShortAltRequest {
  shortAlt: string;
}

export interface UpdateFigureShortAltResponse {
  ref: string;
  pageNumber: number;
  shortAlt: string;
  longDescription: string;
  /** Always false: the PDF (and so its certification) is untouched. */
  pdfWritten: false;
  editedAt: string;
}

/**
 * Mirrors ninja-backend's SHORT_ALT_MAX_LENGTH / LONG_DESCRIPTION_MAX_LENGTH
 * (ai-analysis.service.ts). Duplicated rather than shared, same reasoning as
 * PDF_UA_STRUCTURE_TAGS above -- there's no shared package between these two
 * repos, and these are stable, rarely-changing limits. Used only for
 * disabling Save and showing a character count before the round trip; the
 * backend's own validation is still the real authority on a save.
 */
export const FIGURE_ALT_MAX_LENGTH = 125;
export const FIGURE_LONG_DESCRIPTION_MAX_LENGTH = 1000;
