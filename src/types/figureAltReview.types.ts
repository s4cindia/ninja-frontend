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
}

export interface FigureAltReviewItem {
  /** "{objNum}-{gen}" -- stable across any edit that doesn't itself rewrite
   * this exact element; re-resolved fresh server-side on every request. */
  ref: string;
  pageNumber: number;
  bbox: StructureTagBoundingBox;
  /** null when the element has no /Alt key at all; '' is a deliberate
   * decorative marker (PDF/UA-compliant), not "missing". */
  alt: string | null;
  longDescription: string | null;
  hasLongDescription: boolean;
  caption: string | null;
  flags: FigureAltReviewFlags;
  lastEditedBy: string | null;
  lastEditedAt: string | null;
}

export interface UpdateFigureAltRequest {
  alt: string;
  longDescription?: string;
}

export interface UpdateFigureAltResponse {
  ref: string;
  pageNumber: number;
  alt: string;
  before: string | null;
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
