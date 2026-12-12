/**
 * Plain-language text for the Accessible EPUB modal (EPUB-from-certified-PDF,
 * Phase 2, PR H): build issues, release blockers, features, hazards, and the
 * mapping between the stored hazard list and AccessibilityHazardsSelector.
 *
 * Codes without an entry fall back to the backend's own message, which is
 * already written for people and may carry counts this text would lose.
 */

import type { EpubBlocker, EpubBuildIssue } from '@/services/epub-from-pdf.service';

const ISSUE_WORDS: Record<string, string> = {
  PAGE_SOURCE_FROM_PDF_ID:
    "The EPUB's page numbers are labelled with the PDF's internal document ID, because no print ISBN is set. Set the print ISBN in the job's Settings, then rebuild the EPUB.",
  PAGE_SOURCE_MISSING:
    "The EPUB has a page list, but nothing says which edition its page numbers come from. Set the print ISBN in the job's Settings, then rebuild.",
  COVER_RENDER_FAILED:
    "Page 1 of the PDF couldn't be turned into a cover, so the EPUB has no cover. Upload a cover, then rebuild.",
  COVER_UNAVAILABLE: "The uploaded cover couldn't be read back. Upload it again, then rebuild.",
  IMAGE_DOWNSCALED: 'Some images were made smaller to keep the EPUB within its size limits.',
  FIGURE_SPANS_PAGES: 'Some figures run across two pages in the PDF; only the part on the first page is shown.',
  LINK_TARGET_UNRESOLVED: "Some links point to pages with nothing on them, so they're kept as plain text.",
};

const BLOCKER_WORDS: Record<string, string> = {
  PUBLICATION_NOT_CONFIRMED: 'The creators and publisher must be confirmed (Publication, above).',
  HAZARDS_NOT_CONFIRMED: 'The accessibility hazards must be confirmed (Hazards, above).',
  HAZARDS_UNKNOWN: 'The confirmed hazards say "unknown". State the actual hazards and confirm them again (Hazards, above).',
  COVER_NOT_CONFIRMED: 'The cover must be confirmed (Cover, above).',
  COVER_NOT_IN_BUILD: "The EPUB's cover is not the confirmed one. Rebuild the EPUB, or confirm the current cover again.",
  ISBN_MISSING: "The EPUB edition's ISBN must be set (job Settings).",
  CERTIFYING_ORGANISATION_MISSING: 'An admin must set the certifying organisation in the tenant settings.',
  NOT_REQUESTED: 'An accessible EPUB was not requested for this job (job Settings).',
};

export const issueInPlainWords = (issue: Pick<EpubBuildIssue, 'code' | 'message'>) => ISSUE_WORDS[issue.code] ?? issue.message;
export const blockerInPlainWords = (blocker: EpubBlocker) => BLOCKER_WORDS[blocker.code] ?? blocker.message;

export const BUILD_STATUS_WORDS: Record<string, string> = {
  QUEUED: 'Waiting to start', RUNNING: 'Building', SUCCEEDED: 'Built', FAILED: 'Failed',
};

export const BUILD_STAGE_WORDS: Record<string, string> = {
  reading: 'Reading the certified PDF',
  model: 'Working out the book structure',
  images: 'Preparing images and the cover',
  writing: 'Writing the EPUB',
  storing: 'Storing the EPUB',
  'handing-off': 'Starting the EPUB checks',
};

export const FEATURE_WORDS: Record<string, string> = {
  structuralNavigation: 'Headings for navigation',
  tableOfContents: 'Table of contents',
  readingOrder: 'Reading order follows the certified PDF',
  alternativeText: 'Images have alternative text',
  longDescription: 'Long descriptions for complex images',
  pageBreakMarkers: 'Page-break markers',
  pageNavigation: 'Page list (go to a printed page)',
  index: 'Index linked to its pages',
};

export const ACCESS_MODE_WORDS: Record<string, string> = { textual: 'Text', visual: 'Images' };

// ─── Hazards ─────────────────────────────────────────────────────────────

export const HAZARD_WORDS: Record<string, string> = {
  none: 'None',
  unknown: 'Unknown (not assessed)',
  flashing: 'Flashing',
  noFlashingHazard: 'No flashing hazard',
  unknownFlashingHazard: 'Flashing not assessed',
  motionSimulation: 'Motion simulation',
  noMotionSimulationHazard: 'No motion simulation hazard',
  unknownMotionSimulationHazard: 'Motion simulation not assessed',
  sound: 'Sound',
  noSoundHazard: 'No sound hazard',
  unknownSoundHazard: 'Sound not assessed',
};

export const hazardWords = (h: string) => HAZARD_WORDS[h] ?? h;

/** AccessibilityHazardsSelector's value: a single choice, or several hazards. '' = nothing chosen. */
export type SelectorHazardValue = string | string[];

const SELECTOR_SINGLE = ['none', 'flashing', 'motionSimulation', 'sound'];
const SELECTOR_MULTI = ['flashing', 'motionSimulation', 'sound'];

/**
 * The selector's value for a stored hazard list, or null when the selector
 * can't show it (e.g. "unknown", "noSoundHazard", mixes). Never rewrites a
 * stored value: an unrepresentable list is shown as stored and has to be
 * reviewed before it can be confirmed.
 */
export function selectorValueOf(stored: string[] | null): SelectorHazardValue | null {
  if (stored === null) return '';
  if (stored.length === 1 && SELECTOR_SINGLE.includes(stored[0])) return stored[0];
  if (stored.length > 1 && stored.every((h) => SELECTOR_MULTI.includes(h)) && new Set(stored).size === stored.length) return [...stored];
  return null;
}

/** The hazard list for a selector value; null while the choice is incomplete. */
export function storedValueOf(value: SelectorHazardValue): string[] | null {
  if (Array.isArray(value)) return value.length > 0 ? [...value] : null;
  return value ? [value] : null;
}
